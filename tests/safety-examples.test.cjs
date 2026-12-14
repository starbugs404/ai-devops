const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { test, before, after } = require('node:test');

const root = path.resolve(__dirname, '..');
const bash = process.env.AI_DEVOPS_BASH || (process.platform === 'win32'
  ? path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe')
  : 'bash');
let fixtureDir;
let fixtureParent;

function example(file, name) {
  const markdown = fs.readFileSync(path.join(root, file), 'utf8');
  const marker = `<!-- test: ${name} -->`;
  const start = markdown.indexOf(marker);
  assert.notEqual(start, -1, `Missing example ${name}`);
  const match = markdown.slice(start + marker.length).match(/^\s*```bash\r?\n([\s\S]*?)\r?\n```/);
  assert.ok(match, `Missing Bash block for ${name}`);
  return match[1].replace(/\r\n/g, '\n');
}

function run(script, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bash, ['--noprofile', '--norc', '-o', 'pipefail', '-c', script], {
      cwd: fixtureDir || root,
      env: { ...process.env, LC_ALL: 'C', MSYS_NO_PATHCONV: '1', ...extraEnv },
      windowsHide: true,
      timeout: 15000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

function fixture(name, content) {
  fs.writeFileSync(path.join(fixtureDir, name), content);
}

before(async () => {
  fixtureParent = fs.realpathSync(os.tmpdir());
  fixtureDir = fs.mkdtempSync(path.join(fixtureParent, 'ai-devops-tests-'));
  const tools = await run('command -v awk grep openssl timeout');
  assert.equal(tools.code, 0, tools.stderr);
});

after(() => {
  if (fixtureDir) {
    assert.equal(path.dirname(path.resolve(fixtureDir)), fixtureParent);
    assert.ok(path.basename(fixtureDir).startsWith('ai-devops-tests-'));
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('log summaries retain timestamps and events without request, cookie, SQL, or multiline secrets', async () => {
  fixture('events.log', [
    '2026/12/14 12:00:00 [error] upstream timed out, request: GET /?token=FAKE_TOKEN_1',
    '2026-12-14T12:01:02.123456789Z PHP Fatal Cookie: session=FAKE_COOKIE_2',
    '2026-12-14T12:02:03+09:00 [crit] MaxRequestWorkers SQL=FAKE_SQL_3',
    'Authorization: Bearer FAKE_MULTILINE_4',
    '[Mon Dec 14 12:03:00 2026] Segmentation fault FAKE_APACHE_5',
    '2026-12-14T12:04:00Z normal request FAKE_UNRELATED_6',
  ].join('\n') + '\n');
  const result = await run(example('references/safe-output.md', 'safe-log-summary') + '\ntail -n 5000 events.log | safe_log_summary');
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|Authorization|Cookie|SQL=|request:/);
  assert.match(result.stdout, /lines=6 unknown_timestamps=1/);
  assert.match(result.stdout, /first=2026\/12\/14 12:00:00/);
  assert.match(result.stdout, /last=2026-12-14T12:04:00Z/);
  assert.match(result.stdout, /event=2026-12-14 12:00 upstream_timeout count=1/);
  assert.match(result.stdout, /event=2026-12-14 12:00 segfault count=1/);
});

test('empty logs and failed log producers remain distinguishable', async () => {
  const helper = example('references/safe-output.md', 'safe-log-summary');
  const empty = await run(helper + '\nprintf "" | safe_log_summary');
  assert.equal(empty.code, 0, empty.stderr);
  assert.equal(empty.stdout.trim(), 'lines=0 unknown_timestamps=0');
  const failed = await run(helper + '\n(false | safe_log_summary); exit $?');
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /lines=0/);
});

test('kernel summaries retain OOM and I/O signals without copying process text', async () => {
  fixture('kernel.log', '2026-12-14T12:00:00+0900 kernel: Out of memory: Killed process FAKE_KERNEL\n[Mon Dec 14 12:00:00 2026] I/O error FAKE_DEVICE\n');
  const result = await run(example('references/safe-output.md', 'safe-log-summary') + '\ncat kernel.log | safe_log_summary');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /event=2026-12-14 12:00\+0900 oom count=1/);
  assert.match(result.stdout, /event=2026-12-14 12:00 io_error count=1/);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_/);
});

test('journal notice lines are not counted as log lines', async () => {
  const helper = example('references/safe-output.md', 'safe-log-summary');
  const none = await run(helper + "\nprintf -- '-- No entries --\\n' | safe_log_summary");
  assert.equal(none.code, 0, none.stderr);
  assert.equal(none.stdout.trim(), 'lines=0 unknown_timestamps=0\nno_entries=1');
  const boot = await run(helper + "\nprintf -- '-- Boot 0123abcd --\\n2026-12-14T12:00:00+0900 host sshd[1]: Accepted publickey for FAKE_USER\\n' | safe_log_summary");
  assert.equal(boot.code, 0, boot.stderr);
  assert.match(boot.stdout, /^lines=1 unknown_timestamps=0$/m);
  assert.doesNotMatch(boot.stdout, /no_entries/);
  assert.match(boot.stdout, /event=2026-12-14 12:00\+0900 ssh_accepted count=1/);
  assert.doesNotMatch(boot.stdout + boot.stderr, /FAKE_/);
});

test('Apache, php-fpm and dmesg -T timestamps are normalized and common upstream and pool errors are counted', async () => {
  fixture('formats.log', [
    '[Mon Dec 14 21:00:01.123456 2026] [mpm_prefork:error] [pid 1] AH00161: server reached MaxRequestWorkers FAKE_A',
    '[14-Dec-2026 21:00:02] WARNING: [pool www] server reached pm.max_children setting (5) FAKE_B',
    '[Mon Dec  4 21:00:04 2026] Out of memory: Killed process 123 (FAKE_C)',
    '2026/12/14 21:00:05 [error] 30#30: *1 connect() failed (111: Connection refused) while connecting to upstream, client: 203.0.113.9, request: "GET /?FAKE_D"',
    '2026/12/14 21:00:06 [crit] 30#30: *2 connect() to unix:/run/php-fpm/www.sock failed (13: Permission denied) while connecting to upstream FAKE_E',
    '2026/12/14 21:00:07 [warn] 30#30: an upstream response is buffered FAKE_F',
    '[14-Dec-2026 21:00:08] WARNING: [pool www] seems busy (you may need to increase pm.start_servers) FAKE_G',
  ].join('\n') + '\n');
  const result = await run(example('references/safe-output.md', 'safe-log-summary') + '\ncat formats.log | safe_log_summary');
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^lines=7 unknown_timestamps=0$/m);
  assert.match(result.stdout, /event=2026-12-04 21:00 oom count=1/);
  assert.match(result.stdout, /event=2026-12-14 21:00 worker_limit count=1/);
  assert.match(result.stdout, /event=2026-12-14 21:00 level_error count=2/);
  assert.match(result.stdout, /event=2026-12-14 21:00 fpm_max_children count=1/);
  assert.match(result.stdout, /event=2026-12-14 21:00 upstream_connect_failed count=2/);
  assert.match(result.stdout, /event=2026-12-14 21:00 level_warn count=1/);
  assert.match(result.stdout, /event=2026-12-14 21:00 fpm_busy count=1/);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|203\.0\.113|sock|request/);
});

test('log summary regular expressions avoid interval braces unsupported by mawk and gawk 3.1', () => {
  const helper = example('references/safe-output.md', 'safe-log-summary');
  assert.doesNotMatch(helper, /[\])][{][0-9]/);
});

test('log summary groups repeated events by hour and prints them in time order', async () => {
  const lines = [];
  for (let i = 0; i < 300; i++) lines.push(`2026-12-14T13:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z PHP Fatal FAKE_${i}`);
  lines.push('2026-12-14T09:10:00Z PHP Fatal FAKE_EARLY');
  lines.push('no timestamp PHP Fatal FAKE_UNKNOWN');
  fixture('repeat.log', lines.join('\n') + '\n');
  const result = await run(example('references/safe-output.md', 'safe-log-summary') + '\ncat repeat.log | safe_log_summary');
  assert.equal(result.code, 0, result.stderr);
  const events = result.stdout.split('\n').filter(line => line.startsWith('event='));
  assert.deepEqual(events, [
    'event=2026-12-14 09:00Z php_fatal count=1',
    'event=2026-12-14 13:00Z php_fatal count=300',
    'event=unknown php_fatal count=1',
  ]);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_/);
});

test('logrotate secret check counts suspicious lines per file without printing them', async () => {
  fixture('rotate-a', '/var/log/a.log {\npostrotate\n  mysqladmin -uroot -pFAKE_PW flush-logs\n  mkdir -p /var/run/a\n  mysql --password=FAKE_PW2 -e x\nendscript\n}\n');
  fixture('rotate-b', '/var/log/b.log {\npostrotate\n  curl -u svc:FAKE_PW3 https://example.invalid\n  curl -H "Authorization: Bearer FAKE_TOKEN" https://example.invalid\nendscript\n}\n');
  fixture('rotate-c', '/var/log/c.log {\ndaily\npostrotate\n  /bin/kill -HUP `cat /var/run/c.pid` --pidfile x\nendscript\n}\n');
  const command = example('references/security.md', 'logrotate-secrets').replace('/etc/logrotate.d/* /etc/logrotate.conf', 'rotate-a rotate-b rotate-c');
  const result = await run(command + '\nexit 0');
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'rotate-a:2\nrotate-b:2\nrotate-c:0\n');
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|mysqladmin|Bearer/);
});

test('cache status samples keep allowed numeric fields only', async () => {
  fixture('cache.txt', [
    'apcu_num_hits: 120', 'apcu_avail_mem: 1048576', 'opcache_opcache_hit_rate: 99.52', 'opcache_cache_full: false',
    'apcu_cache_list: FAKE_KEY', 'opcache_hits: FAKE_VALUE', 'apcu_start_time: 1765700000:FAKE', '<html>FAKE_HTML</html>', 'user_secret: 42',
  ].join('\n') + '\n');
  const result = await run('curl() { cat cache.txt; }\nsleep() { :; }\n' + example('references/web-php.md', 'cache-status'));
  assert.equal(result.code, 0, result.stderr);
  assert.equal((result.stdout.match(/apcu_num_hits: 120/g) || []).length, 2);
  assert.match(result.stdout, /apcu_avail_mem: 1048576/);
  assert.match(result.stdout, /opcache_opcache_hit_rate: 99\.52/);
  assert.match(result.stdout, /opcache_cache_full: false/);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|cache_list|opcache_hits|apcu_start_time|user_secret|html/);
});

test('SSH source counts mask IPv4 sources and never print account names', async () => {
  fixture('sshd.log', [
    'Dec 14 21:00:01 host sshd[1]: Invalid user FAKE_USER1 from 203.0.113.7 port 50000',
    'Dec 14 21:00:02 host sshd[1]: Failed password for invalid user FAKE_USER1 from 203.0.113.7 port 50000 ssh2',
    'Dec 14 21:00:03 host sshd[1]: Failed password for root from 203.0.113.99 port 50001 ssh2',
    'Dec 14 21:00:04 host sshd[1]: Accepted publickey for FAKE_ADMIN from 203.0.113.50 port 50002 ssh2',
    'Dec 14 21:00:05 host sshd[1]: Failed password for invalid user from from 198.51.100.4 port 50003 ssh2',
    'Dec 14 21:00:06 host sshd[1]: Accepted password for FAKE_DEV from 192.0.2.10 port 50004 ssh2',
    'Dec 14 21:00:07 host sshd[1]: Failed password for root from 2001:db8::1 port 50005 ssh2',
  ].join('\n') + '\n');
  const command = example('references/security.md', 'ssh-source-counts')
    .replace("journalctl -u ssh -u sshd --since '24 hours ago' --no-pager", 'cat sshd.log');
  const result = await run(command);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    'src=203.0.113.x failed=3 accepted=1',
    'src=198.51.100.x failed=1 accepted=0',
    'src=other failed=1 accepted=0',
    'src=192.0.2.x failed=0 accepted=1',
    'sources=4',
  ].join('\n') + '\n');
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|root|203\.0\.113\.(7|99|50)\b|2001:db8/);
});

test('external connection counts skip header lines and every loopback form', async () => {
  fixture('ss.txt', [
    'Recv-Q Send-Q Local Address:Port Peer Address:Port',
    '0 0 10.0.0.5:51000 198.51.100.7:3306',
    '0 0 10.0.0.5:51001 198.51.100.7:3306',
    '0 0 127.0.0.1:51002 127.0.0.53:53',
    '0 0 ::ffff:127.0.0.1:51003 ::ffff:127.0.0.1:3306',
    '0 0 [::ffff:127.0.0.1]:51004 [::ffff:127.0.0.1]:6379',
    '0 0 [::1]:51005 [::1]:6379',
    '0 0 ::1:51006 ::1:6379',
    '0 0 10.0.0.5:51007 203.0.113.9:8443',
  ].join('\n') + '\n');
  const result = await run('ss() { cat ss.txt; }\n' + example('references/security.md', 'external-connections'));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n').map(line => line.trim()), ['2 198.51.100.7', '1 203.0.113.9']);
});

test('PHP-FPM pool settings skip missing directories, comments and backup files', async () => {
  fs.mkdirSync(path.join(fixtureDir, 'fpm/base'), { recursive: true });
  fs.mkdirSync(path.join(fixtureDir, 'fpm/rh-php70/php-fpm.d'), { recursive: true });
  fixture('fpm/base/www.conf', '[www]\npm = dynamic\n; pm.max_children = 99\npm.max_children = 50\nuser = FAKE_USER\n');
  fixture('fpm/base/www.conf.orig-20261210', 'pm.max_children = 7\n');
  fixture('fpm/rh-php70/php-fpm.d/www.conf', 'pm = ondemand\npm.max_children = 20\nlisten = FAKE_SOCKET\n');
  const command = example('references/web-php.md', 'fpm-pool-settings')
    .replace('/etc/php /etc/php-fpm.d /etc/opt/rh/rh-php*/php-fpm.d /etc/opt/remi/php*/php-fpm.d /usr/local/etc/php-fpm.d',
      'fpm/missing fpm/base fpm/rh-php*/php-fpm.d fpm/remi-php*/php-fpm.d');
  const result = await run(command);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, [
    '[dir] fpm/base',
    'fpm/base/www.conf:2:pm = dynamic',
    'fpm/base/www.conf:4:pm.max_children = 50',
    '[dir] fpm/rh-php70/php-fpm.d',
    'fpm/rh-php70/php-fpm.d/www.conf:1:pm = ondemand',
    'fpm/rh-php70/php-fpm.d/www.conf:2:pm.max_children = 20',
  ].join('\n') + '\n');
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|missing|= 99|= 7/);
});

test('exported log helper works inside the documented chk runner and preserves producer failure', async () => {
  const runnerDoc = fs.readFileSync(path.join(root, 'references/ssh-runner.md'), 'utf8');
  const preamble = runnerDoc.split('## 2. 프리앰블')[1].match(/```bash\r?\n([\s\S]*?)\r?\n```/)[1];
  const result = await run(preamble + '\n' + example('references/safe-output.md', 'safe-log-summary') + "\nchk 'missing-log' 5 <<'CMD'\nfalse | safe_log_summary\nCMD\n");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\[pipestatus\] 1 0/);
});

test('logrotate inspection returns counts without postrotate authentication headers', async () => {
  fixture('logrotate.conf', '/var/log/example.log {\npostrotate\ncurl -H "Authorization: Bearer FAKE_ROTATE_TOKEN" https://example.invalid\nendscript\n}\n');
  const command = example('references/security.md', 'logrotate-counts')
    .replace('/etc/logrotate.d/* /etc/logrotate.conf', 'logrotate.conf');
  const result = await run(command);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), '1');
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|Authorization|curl/);
});

test('anacron inspection drops comments and malformed values', async () => {
  fixture('anacrontab', 'START_HOURS_RANGE=3-7 # FAKE_COMMENT\nRANDOM_DELAY=10 # FAKE_OTHER\nRANDOM_DELAY=FAKE_INVALID\nOTHER=FAKE_IGNORED\n');
  const command = example('references/security.md', 'anacron-values').replace('/etc/anacrontab', 'anacrontab');
  const result = await run(command);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'START_HOURS_RANGE=3-7\nRANDOM_DELAY=10\n');
});

test('Apache status samples accept typed metrics and discard unknown or malformed fields', async () => {
  fixture('status.txt', 'ServerMPM: event\nBusyWorkers: 12\nIdleWorkers: FAKE_SECRET\nUptime: 123\nTotal Accesses: 42:FAKE_EXTRA\nCookie: FAKE_COOKIE\n');
  const result = await run('curl() { cat status.txt; }\nsleep() { :; }\n' + example('references/web-php.md', 'apache-status'));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /ServerMPM: event/);
  assert.equal((result.stdout.match(/BusyWorkers: 12/g) || []).length, 2);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_|IdleWorkers:|Total Accesses:/);
});

test('access-log aggregation emits only valid HTTP status codes', async () => {
  fixture('access.log', 'a b c d e f g h 200 FAKE_REQUEST\na b c d e f g h 503 FAKE_REQUEST\na b c d e f g h FAKE_TOKEN\n');
  const result = await run(example('references/web-php.md', 'http-status-counts').replace('/var/log/nginx/access.log', 'access.log'));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /1 200/);
  assert.match(result.stdout, /1 503/);
  assert.doesNotMatch(result.stdout + result.stderr, /FAKE_/);
});

test('TLS example accepts a trusted matching certificate and rejects untrusted or wrong-host certificates', async t => {
  const generated = await run("openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout key.pem -out cert.pem -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost'");
  assert.equal(generated.code, 0, generated.stderr);
  const sockets = new Set();
  const server = tls.createServer({
    key: fs.readFileSync(path.join(fixtureDir, 'key.pem')),
    cert: fs.readFileSync(path.join(fixtureDir, 'cert.pem')),
  }, socket => socket.end());
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('tlsClientError', () => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (const scenario of [
      { name: 'trusted matching host', host: 'localhost', trust: true, success: true },
      { name: 'untrusted self-signed certificate', host: 'localhost', trust: false, success: false },
      { name: 'trusted certificate for wrong host', host: 'wrong.invalid', trust: true, success: false },
    ]) {
      await t.test(scenario.name, async () => {
        let command = example('references/web-php.md', 'tls-verification')
          .replace('<도메인>:443', `127.0.0.1:${server.address().port}`)
          .replaceAll('<도메인>', scenario.host);
        if (scenario.trust) command = command.replace('-verify_return_error', '-CAfile cert.pem -verify_return_error');
        const result = await run('unset SSL_CERT_FILE SSL_CERT_DIR\n' + command + '\nstatus=("${PIPESTATUS[@]}"); printf "PIPESTATUS=%s\\n" "${status[*]}"');
        assert.equal(result.code, 0, result.stderr);
        const statuses = result.stdout.match(/PIPESTATUS=([0-9 ]+)/)[1].trim().split(' ').map(Number);
        if (scenario.success) {
          assert.deepEqual(statuses, [0, 0, 0], result.stderr);
          assert.match(result.stdout, /notAfter=/);
        } else {
          assert.notEqual(statuses[1], 0, result.stdout + result.stderr);
          assert.match(result.stderr, /verify error|certificate verify failed/i);
          if (scenario.trust) assert.match(result.stderr, /hostname mismatch/i);
        }
      });
    }
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});
