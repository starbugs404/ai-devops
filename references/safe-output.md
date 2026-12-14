# 원격 로그의 안전한 출력

로그 원문은 SSH 응답, 도구 출력, 로컬 임시 파일에 보내지 않는다. 요청 URL, 쿠키, 인증 헤더, SQL, 오류 메시지에는 비밀이 들어갈 수 있다. 받은 뒤 보고서에서 가리는 것은 늦다.

로그를 읽는 SSH 호출에는 아래 함수를 `ssh-runner.md`의 프리앰블 뒤, `chk` 호출 전에 넣는다. 함수는 원격 Bash 메모리에만 정의하고 `export -f`로 chk의 자식 Bash에 전달한다. 서버에 파일을 만들거나 도구를 설치하지 않는다.

## 로그 요약 함수

<!-- test: safe-log-summary -->
```bash
safe_log_summary() {
  awk '
  function two(v) { return sprintf("%02d", v + 0) }
  function mon(m) { return two((index("JanFebMarAprMayJunJulAugSepOctNovDec", m) + 2) / 3) }
  function timestamp(line,  v, a) {
    if (match(line, /^[0-9][0-9][0-9][0-9][-\/][0-9][0-9][-\/][0-9][0-9][T ][0-9][0-9]:[0-9][0-9]:[0-9][0-9](\.[0-9]+)?(Z|[+-][0-9][0-9]:?[0-9][0-9])?/))
      return substr(line, RSTART, RLENGTH)
    if (match(line, /^\[(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +[0-9]+ [0-9][0-9]:[0-9][0-9]:[0-9][0-9](\.[0-9]+)? [0-9][0-9][0-9][0-9]\]/)) {
      split(substr(line, 2, RLENGTH - 2), a)
      return a[5] "-" mon(a[2]) "-" two(a[3]) " " substr(a[4], 1, 8)
    }
    if (match(line, /^\[[0-9][0-9]-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-[0-9][0-9][0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]\]/)) {
      v = substr(line, 2, RLENGTH - 2)
      return substr(v, 8, 4) "-" mon(substr(v, 4, 3)) "-" substr(v, 1, 2) " " substr(v, 13, 8)
    }
    return "unknown"
  }
  function hour(t,  h, z) {
    if (t == "unknown") return t
    h = substr(t, 1, 13); gsub(/\//, "-", h); sub(/T/, " ", h)
    z = ""; if (match(t, /(Z|[+-][0-9][0-9]:?[0-9][0-9])$/)) z = substr(t, RSTART, RLENGTH)
    return h ":00" z
  }
  function event(name,  key) { key = hour(time) " " name; if (!(key in counts)) keys[++nk] = key; counts[key]++ }
  /^-- .* --$/ { if ($0 ~ /^-- No entries --$/) noentries = 1; next }
  {
    n++
    time = timestamp($0)
    if (n == 1) first = time
    last = time
    if (time == "unknown") unknown++
    if ($0 ~ /\[(crit|alert|emerg)\]/) event("nginx_critical")
    if ($0 ~ /\[(error|[a-z_]+:error)\]/) event("level_error")
    if ($0 ~ /\[(warn|[a-z_]+:warn)\]/) event("level_warn")
    if ($0 ~ /upstream timed out/) event("upstream_timeout")
    if ($0 ~ /connect\(\) (to [^ ]+ )?failed.*upstream/) event("upstream_connect_failed")
    if ($0 ~ /no live upstreams/) event("no_live_upstreams")
    if ($0 ~ /PHP Fatal/) event("php_fatal")
    if ($0 ~ /PHP Warning/) event("php_warning")
    if ($0 ~ /server reached pm\.max_children/) event("fpm_max_children")
    if ($0 ~ /seems busy/) event("fpm_busy")
    if ($0 ~ /Segmentation fault/) event("segfault")
    if ($0 ~ /MaxRequestWorkers|MaxClients/) event("worker_limit")
    if ($0 ~ /child pid .* exit signal/) event("child_exit_signal")
    if ($0 ~ /resuming normal operations/) event("apache_start")
    if ($0 ~ /SIGUSR1|graceful/) event("graceful")
    if ($0 ~ /Starting|Started|Finished/) event("job_activity")
    if ($0 ~ /Failed/) event("failure_marker")
    if ($0 ~ /Accepted (password|publickey)/) event("ssh_accepted")
    if ($0 ~ /Failed password|Invalid user/) event("ssh_failed")
    if (tolower($0) ~ /out of memory|oom-kill|killed process/) event("oom")
    if (tolower($0) ~ /i\/o error|blk_update_request/) event("io_error")
  }
  END {
    printf "lines=%d unknown_timestamps=%d\n", n, unknown
    if (noentries) print "no_entries=1"
    if (n) printf "first=%s\nlast=%s\n", first, last
    for (i = 2; i <= nk; i++) { v = keys[i]; for (j = i - 1; j > 0 && keys[j] > v; j--) keys[j + 1] = keys[j]; keys[j + 1] = v }
    for (i = 1; i <= nk; i++) printf "event=%s count=%d\n", keys[i], counts[keys[i]]
  }'
}
export -f safe_log_summary
```

- 시각, 고정된 이벤트 이름, 건수만 출력한다. 파일 경로, 메시지, 사용자 이름, 연결 주소는 출력하지 않는다.
- 시각 형식: 숫자형 날짜로 시작하는 nginx 로그(`2026/12/14 21:00:00`), Docker `--timestamps`, journal `-o short-iso`는 그대로 쓴다. Apache 2.4 에러 로그와 `dmesg -T`(`[Mon Dec 14 21:00:01.123456 2026]`), php-fpm(`[14-Dec-2026 21:00:02]`)은 `2026-12-14 21:00:01`(서버 로컬 시각, 소수점 이하 버림)로 바꿔 적는다. 그 밖의 형식과 여러 줄 메시지의 이어지는 줄은 `unknown`으로 남긴다.
- 정규식에 `{4}` 같은 반복 표기를 쓰지 않는다. mawk(Debian·Ubuntu 기본 awk)와 gawk 3.1(CentOS 6)은 기본으로 지원하지 않아서, 쓰면 모든 시각이 `unknown`이 된다.
- journal 안내 줄(`-- No entries --`, `-- Boot … --` 등)은 줄 수에 넣지 않는다. 기록이 없으면 `no_entries=1`이 나온다. `lines=0`과 `no_entries=1`이 함께 나오면 "저널을 읽었고 기록이 없음"이다. 알 수 없는 형식을 확인하려고 원문을 출력하지 않는다.
- `first`와 `last`는 읽은 구간의 첫 줄·마지막 줄 시각이다. **24시간 전체를 읽었다는 증거는 아니다.** 시간대와 실제 범위는 `security.md` 1절대로 확인한다. 시각이 unknown인 이벤트는 최근 24시간 판정과 시간 상관 분석에서 제외하고 확인 불가로 적는다.
- 이벤트는 정시 단위로 묶어 `event=2026-12-14 21:00+0900 <이름> count=<건수>`처럼 시각 순으로 출력한다. 시간대가 붙은 형식(`Z`, `+0900`)은 그 표시를 그대로 붙이고, 시각을 모르는 줄은 `unknown`으로 묶어 맨 뒤에 둔다. 같은 오류가 많아도 출력은 (시간, 이벤트)마다 한 줄이다.
- 이벤트는 한 줄의 알려진 패턴과 일치한 횟수다. 패턴 밖의 오류도 등급 표시(`[error]`, `[core:error]`, `[warn]`)가 있으면 `level_error`, `level_warn`으로 센다. 여러 패턴이 같은 줄에 맞을 수 있고, 알려지지 않은 오류는 세지 않는다. 이벤트가 없다는 것만으로 서비스 정상이나 침해 없음을 판정하지 않는다.
- 생산 명령(`tail`, `docker logs`, `journalctl`)과 함수를 **같은 원격 chk의 파이프라인**에 둔다. 생산 명령 실패·타임아웃·권한 오류가 있으면 요약이 0건이어도 확인 불가다. 파이프라인의 모든 종료 코드를 확인한다.
- 기존 함수가 없거나 파서가 실패하면 해당 로그 점검을 확인 불가로 둔다. 원문 출력으로 대체하지 않는다.
