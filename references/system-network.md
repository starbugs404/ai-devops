# 시스템 · 네트워크 · Docker

아래 명령은 모두 `ssh-runner.md`의 `chk` 블록 안에서 실행한다. 시간 제한과 종료 코드(`[pipestatus]`) 표시는 chk가 맡는다. 기준은 `thresholds.md`를 따른다.

커널 로그를 읽는 호출은 `safe-output.md`의 `safe_log_summary` 함수를 원격 프리앰블에 정의하고 export한다. 로그 원문은 도구 출력으로 보내지 않는다.

## 1. 기본 리소스 (quick 이상)

```bash
uptime
nproc
free -m
df -hP -x tmpfs -x devtmpfs -x overlay -x squashfs
df -iP -x tmpfs -x devtmpfs -x overlay -x squashfs
vmstat 1 5
```

- `vmstat`의 **첫 데이터 행은 부팅 이후 평균**이므로 버린다. 나머지 4개 행으로 CPU(100 − id), wa, si/so를 계산한다. 4초 표본이므로 "단기 관측"이라고 적는다.
- `b` 열은 I/O 등으로 끊을 수 없는 대기(D 상태)에 있는 프로세스 수다(`r` 열이 실행 대기). 표본에서 계속 1 이상이면 1.1절의 D 상태 확인 결과와 함께 적는다.
- st(steal)가 5%를 넘으면 비고에 적는다(가상화 호스트 경합).
- 상위 프로세스는 명령 인자 없이 본다. `tty`·`stat`·`time`은 1.1절의 터미널 프로세스를 찾는 데 쓴다:

```bash
ps -eo pid,ppid,user,tty,stat,etime,time,%cpu,%mem,rss,comm --sort=-%cpu | awk 'NR<=16'
```

- `ps`의 `%CPU`는 지금 순간의 값이 아니라 **프로세스가 떠 있던 기간 전체의 평균**이다. 최근에 CPU를 많이 쓰기 시작한 프로세스는 아래쪽에 있을 수 있다. 참고값으로만 적고, CPU 판정은 `vmstat`으로 한다.
- `head` 대신 `awk 'NR<=16'`(제목 1줄 + 15개)으로 자른다. `head`가 먼저 끝나면 `ps`가 SIGPIPE(141)로 끝나 "일부만 확인"이 될 수 있다.

### 1.1 터미널에 붙어 헛도는 프로세스 · D/Z 상태 (quick 이상)

서비스가 아니라 사람이 쓰는 창(pts)의 프로세스가 CPU 하나를 잡고 계속 돌 수 있다. 예를 들어 스크립트 입력에 여러 줄 문장을 잘못 붙여 넣으면, 셸이 남은 줄을 명령으로 받다가 프롬프트용 명령(`PROMPT_COMMAND`의 `history 1 | sed …` 같은 것)이나 그 자식이 끝나지 않고 돈다. 그 창은 Ctrl+C도 먹지 않고, 서비스 점검에는 잡히지 않은 채 CPU와 load만 오른다.

터미널에 붙어(`tty`가 `?`가 아님) 60초 넘게 실행 중이고 지금 R 상태인 프로세스:

```bash
ps -eo pid,ppid,user,tty,stat,etime,time,%cpu,comm | awk '
function secs(e,  a, d, n, i, t) { d = 0; if (index(e, "-")) { split(e, a, "-"); d = a[1]; e = a[2] } n = split(e, a, ":"); t = 0; for (i = 1; i <= n; i++) t = t * 60 + a[i]; return d * 86400 + t }
NR == 1 || ($4 != "?" && $5 ~ /R/ && secs($6) > 60)'
```

D 상태(I/O를 기다리는 중이라 신호로도 끝나지 않음)와 좀비(Z, 이미 끝났지만 부모가 회수하지 않음) 프로세스:

```bash
ps -eo pid,ppid,user,tty,stat,etime,wchan:20,comm | awk 'NR == 1 || $5 ~ /^[DZ]/'
```

- 명령 인자(`args`)는 보지 않는다(SKILL.md 0.4). 붙여 넣은 문장이나 비밀번호가 인자에 들어 있을 수 있다. `comm`, `tty`, `ppid`만으로도 어느 창의 어느 프로세스인지 찾을 수 있다.
- `etime`은 `[[일-]시:]분:초` 형식이라 awk에서 초로 바꾼다. `etimes`는 procps 3.3 이상에만 있어서(CentOS 6은 3.2.8) 쓰지 않는다.
- 이 점검의 SSH 세션은 터미널 없이(`bash -s`) 돌기 때문에 `tty`가 `?`다. 점검 명령 자신은 걸리지 않는다.
- R 상태는 순간값이다. 며칠째 떠 있는 `top`이나 `vim`도 우연히 R로 찍힐 수 있다. quick(단일 표본)에서는 `TIME`(누적 CPU) / `ELAPSED` 비율로 거른다. 80% 이상이면 떠 있는 내내 CPU 하나를 거의 다 쓴 것이다. standard에서는 아래 두 표본으로 지금도 CPU를 쓰는지 확인한다.
- 커널 스레드(`tty`가 `?`, 이름이 `kworker` 등)가 잠깐 D 상태인 것은 흔하다. D 상태는 단일 표본이면 기록만 하고, 두 표본으로 판정한다.
- 좀비는 CPU·메모리를 쓰지 않고 PID 하나만 차지한다. 몇 개는 흔하다. 같은 부모(`ppid`) 아래 계속 남아 있으면 부모가 자식을 회수하지 않는 것이다. 부모의 `comm`을 함께 적는다. 좀비는 `kill`로 없어지지 않는다(정리는 부모 쪽 조치).

#### 두 표본으로 헛도는지 확인 (standard 이상)

같은 PID의 `TIME`(누적 CPU)이 두 표본 사이에 늘면 지금도 CPU를 쓰는 중이다. 후보는 CPU 상위 5개, 위의 터미널 R 프로세스, D·Z 상태 프로세스다. 한 chk 블록 안에서 후보를 고르고 바로 두 번 잰다(`ssh-runner.md` 4절, chk 제한초 30):

```bash
cand=$(ps -e -o pid= -o tty= -o stat= -o etime= --sort=-%cpu | awk '
function secs(e,  a, d, n, i, t) { d = 0; if (index(e, "-")) { split(e, a, "-"); d = a[1]; e = a[2] } n = split(e, a, ":"); t = 0; for (i = 1; i <= n; i++) t = t * 60 + a[i]; return d * 86400 + t }
NR <= 5 || ($2 != "?" && $3 ~ /R/ && secs($4) > 60) || $3 ~ /^[DZ]/ { print $1 }' | sort -un | paste -sd, -)
echo "cand=$cand"
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  ps -o pid= -o ppid= -o tty= -o stat= -o time= -o comm= -p "$cand" || echo "[fail] $1 ps rc=$?"
}
sample A
sleep 10
sample B
```

- `-o pid=,tty=`처럼 `=`를 한 `-o`에 여러 번 쓰지 않는다. procps 3.2.8(CentOS 6)은 첫 `=` 뒤를 모두 제목으로 읽어서 PID 칸만 나온다. `-o`를 칸마다 따로 쓴다.
- `TIME` 증가량이 실제 경과 시간(두 `t=`의 차)의 80% 이상이면 CPU 하나를 계속 쓰고 있는 것이다. `TIME`은 초 단위라서 10초 간격이면 8초 이상 늘었을 때다.
- B에 없는 PID는 그 사이에 끝난 것이다. 증가량을 계산하지 않는다.
- 두 표본 모두 D 상태인 PID는 "두 표본 연속 D"라고 적고 `wchan`(기다리는 커널 함수)을 함께 적는다. 두 표본 모두 Z인 PID는 "두 표본 연속 Z"라고 적고 부모(`ppid`)를 함께 적는다.

### 1.2 로그인 세션 (standard 이상)

```bash
who -u | sed -E 's/([0-9]+\.[0-9]+\.[0-9]+)\.[0-9]+/\1.x/g'
```

같은 출발지에서 연 세션이 여러 개인지는 서버에서 전체 주소로 센 뒤, 가린 주소와 개수만 받는다:

```bash
who | awk '$NF ~ /^\(.*\)$/ { h = $NF; gsub(/[()]/, "", h); c[h]++ } END { for (k in c) if (c[k] > 1) { m = k; sub(/\.[0-9]+$/, ".x", m); print "dup_source", c[k], m } }'
```

- 출발지 IPv4 주소는 서버에서 마지막 자리를 가린 뒤 받는다. IPv6 주소와 호스트 이름은 가려지지 않으니 보고서에 옮길 때 가린다.
- `who -u`의 `IDLE`에서 `.`은 최근 1분 안에 입력이 있었다는 뜻이고, `old`는 24시간 넘게 입력이 없었다는 뜻이다.
- 오래된 세션이나 같은 출발지의 중복 세션은 그 자체로 문제가 아니다. 정리할지는 운영자가 정한다. 1.1에서 헛도는 프로세스가 나온 창(`tty`)이 있으면, 그 창의 접속 시각과 가린 출발지를 함께 적어 누구의 창인지 찾을 수 있게 한다.

### 1.3 헛도는 터미널 프로세스의 조치 제안 (실행하지 않음)

헛도는 프로세스를 찾아도 점검 중에는 종료하지 않는다(SKILL.md 0.1, 0.7). 보고서의 조치 제안에 사람이 할 순서를 적는다:

1. 작업자는 자기 창 번호를 `tty`로 확인하고, 그 창은 건드리지 않는다.
2. `ps -o pid,ppid,stat,etime,time,comm -t pts/N`으로 문제 창에서 도는 프로세스를 확인한다.
3. 안쪽(자식) 프로세스부터 `kill <PID>`로 끝낸다. 끝나지 않으면 `kill -9 <PID>`, 그래도 안 되면 그 창만 `pkill -9 -t pts/N`. 마지막 방법은 그 창의 셸까지 끝나서 세션이 닫힌다.
4. `tty`가 `?`인 서비스 프로세스와 다른 사람의 세션은 대상이 아니다. 다른 사람의 창이면 먼저 그 사람에게 확인한다.
5. D 상태 프로세스는 `kill -9`로도 끝나지 않는다. 기다리는 디스크·NFS 같은 장치를 먼저 확인한다.

- 종료는 별도 승인이 필요하다고 적는다.
- 원인이 잘못된 붙여 넣기로 보이면 재발 방지도 제안할 수 있다: 스크립트 입력을 한 줄, 허용한 문자만 받도록 검사하고, 스크립트 안의 변수는 따옴표로 감싼다(`[ $path = … ]`는 여러 단어가 들어오면 `too many arguments`로 실패한다).

### 1.4 읽기 전용(`ro`) 마운트 확인 (quick 이상)

디스크 용량(`df`)과 inode가 정상이더라도 커널 I/O 오류 후 파일시스템이 `ro`로 리마운트되면 쓰기 장애가 발생한다.

```bash
awk '$3 ~ /^(ext[234]|xfs|btrfs|nfs|nfs4|cifs)$/ && $4 ~ /(^|,)ro(,|$)/ {print $2, $3, $4}' /proc/mounts
```

- 루트(`/`), 데이터, 웹, 로그 마운트가 비의도적으로 `ro`이면 🔴 위험 후보다. 의도된 `ro` 마운트(예: 읽기 전용 NFS 공유)는 예외다.
- `[pipestatus]`가 `0`이고 출력이 없으면 🟢 정상이다.

### 1.5 시간 동기화 (standard 이상)

로그 24시간 범위, DB 복제 지연, 인증서 만료일, `PEAK_HOURS` 판단은 모두 서버 시각에 의존한다.

```bash
if command -v timedatectl >/dev/null; then
  timedatectl status --no-pager | grep -iE 'Local time|Time zone|NTP|synchronized|clock'
elif command -v chronyc >/dev/null; then
  chronyc tracking | grep -E '^(Reference ID|System time|Last offset|Leap status)'
else
  echo "[unavailable] no timedatectl/chronyc"
fi
```

- `System clock synchronized: yes` 또는 `NTP synchronized: yes` (chronyc는 `Leap status : Normal` 및 offset 수십 ms 이내)면 🟢 정상, 동기화가 꺼져 있거나 실패(`no`, `Not synchronised`)면 🟡 주의다.
- 도구가 없거나 권한·데몬 미응답으로 확인하지 못하면 ⚪ 확인 불가로 적는다.

## 2. OOM · I/O 오류 (quick 이상)

### 2.1 저널 권한 확인 (먼저 실행)

`journalctl`은 권한이 없어도 오류 없이 빈 결과를 낼 수 있다. 그러면 "기록 없음"으로 잘못 판정된다. 저널을 쓰는 항목 전에 한 번 확인한다.

```bash
uptime -s                                   # 부팅 시각
id -nG                                      # root, adm, systemd-journal 포함 여부
journalctl -k -b -n 3 -o short-iso --no-pager | safe_log_summary
```

- 다음 중 하나면 **저널 읽기 불가**다: 출력에 `Hint: You are currently not seeing messages`, `No journal files were opened`, `insufficient permissions`가 있음 / 커널 로그가 한 줄도 없고(`lines=0`) 그룹에 root·adm·systemd-journal이 없음 / `journalctl` 없음(127).
- 이 결과를 이번 실행 동안 기억해서 logrotate와 SSH 로그인 항목(`security.md` 3절, 6절)에도 쓴다.
- `-q`는 쓰지 않는다. 권한 안내 문구를 숨겨서 위 판단을 못 하게 만든다.

### 2.2 커널 로그 검색

저널을 읽을 수 있을 때:

```bash
journalctl -k --since '24 hours ago' -o short-iso --no-pager | safe_log_summary
```

저널 읽기 불가면 `dmesg`로 대체한다:

```bash
dmesg -T | safe_log_summary
```

- `dmesg`는 이번 부팅 기록만 있고 시각이 부정확할 수 있다고 적는다. `kernel.dmesg_restrict=1`이면 권한 오류가 난다(`[pipestatus]` 첫 값이 0이 아님).
- 둘 다 안 되면 확인 불가다. "기록 없음"으로 쓰지 않는다.
- 저널 읽기 권한과 최근 24시간 범위가 확인되고 파이프라인이 모두 성공했을 때만 OOM·I/O 이벤트 없음으로 적는다. 요약에 시각 unknown이 있거나 dmesg만 읽었으면 최근 24시간을 보증하지 않는다(dmesg는 이번 부팅 이후 기록만 있다). dmesg에서 OOM·I/O 이벤트가 나오면 요약의 시각과 함께 "이번 부팅 이후 발생"으로 적는다.

## 3. 파일 디스크립터 (standard 이상)

```bash
cat /proc/sys/fs/file-nr     # 할당됨  미사용  최대
cat /proc/sys/fs/file-max
```

시스템 사용률 = 첫 번째 값 / 세 번째 값.

주요 프로세스(nginx master/worker, mysqld, 컨테이너의 Apache 부모)는 PID를 확인한 뒤 각각 본다:

```bash
pgrep -xo nginx                                                    # master
pgrep -x nginx | grep -vx "$(pgrep -xo nginx)" | awk 'NR<=3'        # worker 3개까지
pgrep -xo 'mysqld|mariadbd'
docker inspect --format '{{.State.Pid}}' <CONTAINER>      # 호스트에서 본 PID
grep 'Max open files' /proc/<PID>/limits
ls -U /proc/<PID>/fd | wc -l
```

- `pgrep -xo nginx`는 master PID만 반환하므로 worker PID도 함께 본다(master는 뺀다). MariaDB 10.5+는 프로세스명이 `mariadbd`다. 컨테이너 안 Apache 워커는 필요하면 `docker top <C> -eo pid,comm`으로 PID를 확인한다.
- 사용률 = 열린 FD 수 / soft limit. `unlimited`면 따로 표시한다.
- 다른 사용자 프로세스라 `/proc/<PID>/fd`를 못 읽으면 확인 불가다. 이때도 `wc -l`은 `0`을 출력하므로, `ls ... | wc -l`은 PID마다 chk를 나눠 마지막 줄에 두고 `[pipestatus]` 첫 값이 0인지 먼저 본다. 0이 아니면 그 `0`은 측정값이 아니다.

## 4. 삭제된 열린 파일 (deep 전용)

`df` 사용량과 실제 파일 크기가 맞지 않거나 디스크가 급증했을 때만, 확인된 PID로 한정해 본다:

```bash
ls -l /proc/<PID>/fd | grep '(deleted)' | head -20        # chk 제한초 15
```

`[pipestatus]` 첫 값이 0이 아니면(권한 없음) 확인 불가다.

전체 `lsof +L1`은 비용이 크므로 쓰지 않는다.

## 5. 네트워크 (standard 이상)

연결 상태별 개수 (파이프라인 하나로 세서 `[pipestatus]`로 성공 여부를 확인할 수 있게 한다):

```bash
ss -s
```

```bash
ss -Htan | awk '{print $1}' | sort | uniq -c | sort -rn     # ESTAB, TIME-WAIT, CLOSE-WAIT, SYN-RECV, LISTEN ...
```

LISTEN 소켓 대기열(Recv-Q 현재 대기 / Send-Q backlog)과 리슨 큐 오버플로는 **한 chk 블록에서 10초 간격 두 표본**으로 받는다(`ssh-runner.md` 4절). 오버플로는 `/proc/net/netstat`을 직접 읽는다. `nstat`은 기본 설정에서 이력 파일을 만들기 때문에 쓰지 않는다.

```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  awk '/^TcpExt:/ { if (!h) { split($0, k); h=1 } else { for (i=2;i<=NF;i++) if (k[i]=="ListenOverflows"||k[i]=="ListenDrops"||k[i]=="TCPTimeWaitOverflow") print k[i], $i } }' /proc/net/netstat || echo "[fail] $1 netstat rc=$?"
  ss -Hlnt || echo "[fail] $1 ss rc=$?"
}
sample A
sleep 10
sample B
```

- ListenOverflows/ListenDrops는 부팅 이후 누적값이므로 두 표본의 증가량으로만 판정한다.
- `TCPTimeWaitOverflow`도 부팅 이후 누적값이다. 5.1의 전체 TIME_WAIT 한도 판정에 쓴다. 누적값과 두 표본 사이 증가량을 함께 본다.
- Recv-Q는 두 표본 모두에서 0보다 클 때만 "두 표본 연속"이라고 적는다.

전체 연결 목록(`ss -tanp` 전체)은 출력하지 않는다. 외부 연결 대조는 `security.md`에서 deep 모드로만 한다.

### 5.1 TIME_WAIT 분포 (standard 이상)

전체 TIME_WAIT 수만으로는 어디에 몰렸는지 알 수 없다. 포트별·목적지별로 나눠 센다. 개수만 세므로 연결 목록 전체를 출력하지 않는다.

```bash
awk '/^TCP:/ { for (i=2;i<=NF;i++) if ($i=="tw") print "tw", $(i+1) }' /proc/net/sockstat || echo "[fail] sockstat rc=$?"   # 전체 TIME_WAIT 수
cat /proc/sys/net/ipv4/tcp_max_tw_buckets || echo "[fail] max_tw_buckets rc=$?"   # 커널이 유지하는 TIME_WAIT 소켓 최대 수
cat /proc/sys/net/ipv4/ip_local_port_range || echo "[fail] port_range rc=$?"        # 출발(임시) 포트 범위: 시작  끝
cat /proc/sys/net/ipv4/tcp_tw_reuse || echo "[fail] tw_reuse rc=$?"               # 0 끔, 1 켜짐, 2 루프백 연결만 켜짐
```

`sysctl` 대신 `/proc/sys` 파일을 읽는다. `sysctl`이 `/usr/sbin`에만 있어 PATH에 없을 수 있고, 읽기 결과는 같다.

분포는 `ss`를 한 번만 조회해서 awk로 함께 센다. TIME_WAIT가 수십만 개인 서버에서 전체 조회를 여러 번 하지 않기 위해서다.

```bash
ss -tan state time-wait | awk 'NR>1 {
  n=split($3,a,":"); lp[a[n]]++
  n=split($4,b,":"); rp[b[n]]++; dst[$4]++
  if (b[n]=="3306") { ip=$4; sub(/:3306$/,"",ip); db[ip]++ }
} END {
  for (k in rp)  print "peer_port",  rp[k],  k
  for (k in lp)  print "local_port", lp[k],  k
  for (k in dst) print "dest",       dst[k], k
  for (k in db)  print "db3306_ip",  db[k],  k
}' | sort -k1,1 -k2,2nr | awk '++c[$1] <= 10'
```

출력은 `구분 개수 값` 세 칸이고, 구분마다 개수가 큰 순서로 최대 10줄이다.

| 구분 | 값 | 쓰는 곳 |
|---|---|---|
| `peer_port` | 상대방 포트 | 3306(DB로 나가는 연결), 443(외부 사용자와의 연결) 등 어디로 몰렸는지 |
| `local_port` | 이 서버 쪽 포트 | 8080/8081(nginx가 뒤쪽 웹 서버로 넘기는 연결), 3306(이 서버 MySQL로 들어온 연결) 등 |
| `dest` | 상대방 IP:포트 | 목적지별 최댓값. 출발 포트 한도와 비교한다 |
| `db3306_ip` | 3306의 상대방 IP | DB 서버별 TIME_WAIT |

- `ss ... state time-wait`는 **State 칸을 빼고** 출력한다. 그래서 `$3` = 이 서버 주소:포트, `$4` = 상대방 주소:포트다. 필터 없는 `ss -tan`은 `$1`이 State라서 칸이 다르다.
- `NR>1`은 헤더 한 줄을 건너뛴다. IPv6는 `[::1]:3306` 형태라 포트는 `split(..., ":")`의 마지막 조각으로 뽑고, IP는 끝의 `:3306`만 떼서 구한다.
- 마지막을 `head`가 아니라 `awk '++c[$1] <= 10'`로 자른다. `head`는 먼저 끝나서 앞의 `sort`가 SIGPIPE(141)로 끝날 수 있고, 그러면 `ssh-runner.md` 3절 기준으로 "일부만 확인"이 된다. 이 awk는 입력을 끝까지 읽는다.
- 구버전이라 `state` 필터가 실패하면(`[pipestatus]` 첫 값이 0이 아님, stderr에 사용법 오류) 필터 없이 조회하고 awk에서 TIME-WAIT만 고른다. 칸이 하나씩 밀리므로 이 서버는 `$4`, 상대방은 `$5`다:

```bash
ss -tan | awk 'NR>1 && $1 ~ /^TIME/ {
  n=split($4,a,":"); lp[a[n]]++
  n=split($5,b,":"); rp[b[n]]++; dst[$5]++
  if (b[n]=="3306") { ip=$5; sub(/:3306$/,"",ip); db[ip]++ }
} END {
  for (k in rp)  print "peer_port",  rp[k],  k
  for (k in lp)  print "local_port", lp[k],  k
  for (k in dst) print "dest",       dst[k], k
  for (k in db)  print "db3306_ip",  db[k],  k
}' | sort -k1,1 -k2,2nr | awk '++c[$1] <= 10'
```

- 보고서의 IP는 마스킹한다(예: `10.0.0.x`, `192.0.2.x`).

해석:
- **전체 한도 (`tcp_max_tw_buckets`)**: 전체 tw가 이 값에 닿으면 커널은 새로 닫히는 연결을 TIME_WAIT 없이 바로 닫고, `/proc/net/netstat`의 `TcpExt` 줄에 있는 `TCPTimeWaitOverflow` 카운터를 올린다. 3.x 이후 업스트림 커널은 이때 로그를 남기지 않으므로 커널 로그가 아니라 이 카운터로 본다. 전체 tw / `tcp_max_tw_buckets` 비율로 판정한다(`thresholds.md`). 이 값은 메모리 크기에 따라 서버마다 다르다. 카운터는 5절 LISTEN 대기열 블록의 `sample()`에서 두 표본으로 함께 읽는다.
  - 부팅 이후 누적값이 0보다 크면 한도에 닿은 적이 있다는 뜻이다. 언제였는지는 알 수 없다고 적는다.
  - 두 표본 사이에 늘었으면 지금 한도를 넘고 있다는 뜻이다.
  - `TCPTimeWaitOverflow` 줄이 나오지 않으면(이 카운터가 없는 오래된 커널) overflow 여부는 확인 불가로 적고 비율로만 판정한다. 카운터가 없을 때는 그 줄만 빠지고 `[fail]`은 나오지 않는다. `[fail] … netstat`은 `/proc/net/netstat` 자체를 못 읽었을 때 나오고, 이때는 ListenOverflows/ListenDrops도 함께 확인 불가다.
- **출발 포트 한도**: 같은 목적지 IP:포트로 나가는 연결은 이 서버의 출발 포트로만 구분된다. 그래서 목적지 하나에 쌓인 TIME_WAIT를 출발 포트 범위 크기(끝 − 시작 + 1)와 비교한다. 전체 tw가 아니라 **`dest` 줄의 최댓값**을 쓴다.
- `tcp_tw_reuse=1`이면 나가는 연결이 TIME_WAIT 상태의 출발 포트를 다시 쓸 수 있어 여유가 생긴다(`2`는 루프백 연결에만 적용되므로 다른 서버로 가는 연결에는 꺼진 것과 같다). 그래도 목적지 하나에 TIME_WAIT가 범위의 절반을 넘으면 연결을 너무 자주 새로 맺는 구조라는 신호로 보고 주의로 판정한다. `tcp_tw_reuse` 값은 비고에 적는다.
- **`peer_port` 3306이 많으면**: 이 서버의 앱(PHP 등)이 요청이나 쿼리마다 DB 연결을 새로 맺고 끊는다는 뜻이다. `db3306_ip`로 어느 DB 서버에 몰렸는지 본다. TIME_WAIT는 보통 약 60초 남으므로 대략 `tw 수 / 60`이 초당 새 연결 수다. 앱이 요청 하나에 DB 연결을 한 번만 맺는지 확인하고, 연결 풀(ProxySQL 등)이나 persistent 연결을 제안한다. 커널 쪽 완화책으로는 `tcp_tw_reuse=1`을 제안할 수 있다. `tcp_tw_recycle`은 NAT 뒤 클라이언트 연결을 끊는 문제가 있어 제안하지 않는다.
- **`local_port`가 뒤쪽 웹 서버 포트(예: 8080, 8081)이고 nginx가 `proxy_pass`로 넘기는 구조면**: nginx가 뒤쪽으로 넘길 때마다 연결을 새로 만들고 끊는다는 뜻이다. `upstream` 블록에 `keepalive`, `proxy_http_version 1.1;`, `proxy_set_header Connection "";`를 쓰도록 제안한다. `upstream` 블록 없이 `proxy_pass`에 주소를 바로 적으면 keepalive가 꺼져 있다. 설정은 읽어서 확인만 한다.
- `local_port` 3306은 다른 곳에서 이 서버의 MySQL로 들어왔다가 끊긴 연결이다. 10050(Zabbix 에이전트)처럼 모니터링이 만드는 TIME_WAIT는 보통 신경 쓰지 않아도 된다.
- 이 목록은 호스트 네트워크 공간 기준이다. 컨테이너 안의 연결은 따로 보이지 않을 수 있다고 적는다.
- 전체 tw 수와 포트별 합이 크게 다르면 측정 시각 차이일 수 있으니 순간값이라고 적는다.

예시 (실제 점검 사례를 익명화함):

| 측정값 | 값 |
|---|---|
| 전체 TIME_WAIT | 약 230,000 |
| `peer_port` 3306 (DB로 나가는 연결) | 약 182,000 |
| `dest` 최댓값(DB 서버 한 대 `10.0.0.x:3306`) | 약 33,000 |
| `ip_local_port_range` | 1024 65535 (약 64,500개) |
| `tcp_tw_reuse` | 1 |
| `tcp_max_tw_buckets` | 확인하지 않음 |

목적지 하나 최댓값 약 33,000은 범위의 약 51%로 50%를 넘으므로 🟡 주의. 앱이 DB에 1초에 약 3,000번 새로 연결한다는 뜻이고, 연결 풀이나 persistent 연결을 조치 제안에 적는다. 영향 근거(연결 실패 로그 등)가 없으면 위험으로 올리지 않는다. 이 사례에서는 `tcp_max_tw_buckets`를 확인하지 않았으므로 전체 한도 대비 비율은 판정하지 않는다. 예를 들어 이 값이 약 262,000인 서버라면 약 88%라서 전체 한도 기준으로도 주의가 된다.

### 5.2 출발 포트 범위와 예약 포트 (standard 이상)

출발 포트 범위를 넓혀 두면, 나가는 연결이 범위 안에 드는 3306, 8080, 8081, 10050 같은 서비스 포트를 출발 포트로 잠깐 가져갈 수 있다. 서비스가 떠 있는 동안에는 커널이 그 포트를 내주지 않지만, `restart`로 서비스가 포트를 잠깐 놓은 사이에 가져가면 서비스가 다시 뜨면서 `Address already in use`로 실패할 수 있다. `reload`(graceful)는 듣던 포트를 놓지 않아 이 문제가 없다. 재부팅 때는 보통 서비스가 먼저 떠서 드물다. `ip_local_reserved_ports`에 적은 포트는 나가는 연결이 쓰지 않는다.

```bash
cat /proc/sys/net/ipv4/ip_local_port_range || echo "[fail] port_range rc=$?"
cat /proc/sys/net/ipv4/ip_local_reserved_ports || echo "[fail] reserved_ports rc=$?"      # 쉼표 목록, 연속 구간은 40000-40100처럼 표시. 비어 있으면 예약 없음
ss -tlnH | awk '{print $4}' | awk -F: '{print $NF}' | sort -un | tr '\n' ','   # 듣고 있는 TCP 포트 (헤더 없음)
```

- `ss -tlnH`가 실패하면(`-H` 없는 구버전) `ss -tln`으로 한 번 다시 시도하고(SKILL.md 2절) 헤더를 건너뛴 뒤 로컬 주소 칸(`$4`)을 쓴다.
- 예약 포트 파일이 없으면(커널이 오래됨) `[fail] reserved_ports`가 나오고 확인 불가로 적는다.
- UDP 리슨 포트는 보지 않는다.

판정:
- **출발 포트 범위 안에 드는 리슨 포트** 중 예약되지 않은 것이 있으면 🟡 주의. 해당 포트 목록을 적는다. 포트 번호가 1024 이상인지는 따지지 않는다. 범위 시작은 1024보다 낮게 설정할 수도 있어서, 그때는 범위 안의 1024 미만 리슨 포트도 대상이다.
- 범위 시작이 1024 이상이면 80, 443처럼 그보다 작은 포트는 범위 밖이라 자연히 빠진다.
- 범위 안의 리슨 포트가 모두 예약돼 있거나, 범위와 겹치는 리슨 포트가 없으면 🟢 정상.
- `Address already in use`로 서비스 시작이 실패한 기록이 함께 있으면 위험 후보로 적는다.

조치 제안(실행하지 않음, 문구로만): 예약되지 않은 포트를 넣어 `sysctl -w net.ipv4.ip_local_reserved_ports=<포트목록>`로 바로 적용하고, 재부팅 뒤에도 유지되게 `/etc/sysctl.d/90-reserved-ports.conf`에 `net.ipv4.ip_local_reserved_ports = <포트목록>`을 저장하도록 제안한다. 이미 맺어진 연결은 끊기지 않고 앞으로 나가는 연결만 그 포트를 피하므로 서비스 중에 바꿔도 안전하다고 적는다. 변경은 별도 승인이 필요하다고 밝힌다.

## 6. Docker (quick 이상)

```bash
docker ps -a --format '{{.Names}}\t{{.Status}}\t{{.Image}}'
```

환경 파일의 예상 컨테이너 목록과 대조한다. 목록에 있는데 보이지 않거나 `Exited`이면 위험 후보다.

컨테이너별로 필요한 필드만 본다. 전체 `docker inspect`는 환경변수(비밀번호 포함 가능)가 나오므로 금지다.

```bash
docker inspect --format \
  'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} started={{.State.StartedAt}} created={{.Created}} memlimit={{.HostConfig.Memory}}' \
  <CONTAINER>
docker stats --no-stream --format '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' <CONTAINER>
```

해석:
- `RestartCount`는 누적값이다. 컨테이너가 다시 만들어지면 0이 된다. `created`와 `started`가 크게 다르면 재생성이 아니라 재시작이다.
- `OOMKilled=false`는 "현재 컨테이너 수명 안에서 마지막 종료가 OOM이 아니었다"는 뜻이다. 과거 OOM이 없었다고 단정하지 않는다. 2번 항목의 커널 로그와 대조한다.
- `memlimit=0`이면 한도 없음이다. 이때는 호스트 메모리 기준으로만 판정한다. 한도가 있으면 호스트와 컨테이너를 **따로** 판정한다.
- healthcheck가 설정되지 않았으면 `health=none`이다. 이것은 해당 없음이고 정상이 아니다.
- `json-file` 로그 드라이버를 쓰는 컨테이너가 로그 로테이션(`max-size`) 없이 호스트 디스크를 채울 수 있으므로, `standard` 이상이거나 디스크 사용률이 높을 때 회전 설정과 로그 파일 크기를 확인한다(로그 본문은 읽지 않는다):

```bash
docker inspect --format '{{.Name}} type={{.HostConfig.LogConfig.Type}} max-size={{index .HostConfig.LogConfig.Config "max-size"}} max-file={{index .HostConfig.LogConfig.Config "max-file"}} {{.LogPath}}' <CONTAINER>
# LogPath가 있으면 크기만 확인
ls -lh <LogPath>
```

- `LogConfig.Config`는 통째로 출력하지 않고 `max-size`·`max-file`만 뽑는다. 드라이버에 따라(splunk 등) Config에 토큰이 들어 있다. `/etc/docker/daemon.json`도 같은 이유로 읽지 않는다.
- 데몬 설정(`daemon.json`의 `log-opts`)은 컨테이너를 만들 때 그 컨테이너 설정에 복사된다. 그래서 위 값이 그 컨테이너에 실제로 적용된 값이다. 데몬 설정을 나중에 바꿨어도 기존 컨테이너는 다시 만들기 전까지 그대로다.
- `type=json-file`인데 `max-size`가 비어 있으면 회전하지 않는다. 지금 크기가 작아도 비고에 적는다. `type=local`은 기본으로 회전한다.
- 컨테이너 로그 파일이 1GB 이상이면 🟡 주의, 호스트 디스크 포화(90% 초과 등)와 겹치면 🔴 위험 후보다. `LogPath`에 접근 권한이 없으면(보통 root만 읽음) ⚪ 확인 불가로 둔다.
