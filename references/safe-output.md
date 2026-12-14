# 원격 로그의 안전한 출력

로그 원문은 SSH 응답, 도구 출력, 로컬 임시 파일에 보내지 않는다. 요청 URL, 쿠키, 인증 헤더, SQL, 오류 메시지에는 비밀이 들어갈 수 있다. 받은 뒤 보고서에서 가리는 것은 늦다.

로그를 읽는 SSH 호출에는 아래 함수를 `ssh-runner.md`의 프리앰블 뒤, `chk` 호출 전에 넣는다. 함수는 원격 Bash 메모리에만 정의하고 `export -f`로 chk의 자식 Bash에 전달한다. 서버에 파일을 만들거나 도구를 설치하지 않는다.

## 로그 요약 함수

<!-- test: safe-log-summary -->
```bash
safe_log_summary() {
  awk '
  function timestamp(line, value) {
    if (match(line, /^[0-9]{4}[-\/][0-9]{2}[-\/][0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})?/)) {
      value = substr(line, RSTART, RLENGTH)
      return value
    }
    return "unknown"
  }
  function event(name) { counts[time " " name]++ }
  {
    time = timestamp($0)
    if (NR == 1) first = time
    last = time
    if (time == "unknown") unknown++
    if ($0 ~ /\[(crit|alert|emerg)\]/) event("nginx_critical")
    if ($0 ~ /upstream timed out/) event("upstream_timeout")
    if ($0 ~ /no live upstreams/) event("no_live_upstreams")
    if ($0 ~ /PHP Fatal/) event("php_fatal")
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
    printf "lines=%d unknown_timestamps=%d\n", NR, unknown
    if (NR) printf "first=%s\nlast=%s\n", first, last
    for (key in counts) printf "event=%s count=%d\n", key, counts[key]
  }'
}
export -f safe_log_summary
```

- 시각, 고정된 이벤트 이름, 건수만 출력한다. 파일 경로, 메시지, 사용자 이름, 연결 주소는 출력하지 않는다.
- 숫자형 날짜로 시작하는 nginx 로그, Docker `--timestamps`, journal `-o short-iso`를 처리한다. Apache 기본 날짜 형식이나 여러 줄 메시지는 `unknown`으로 남긴다. 알 수 없는 형식을 확인하려고 원문을 출력하지 않는다.
- `first`와 `last`는 읽은 구간의 첫 줄·마지막 줄 시각이다. **24시간 전체를 읽었다는 증거는 아니다.** 시간대와 실제 범위는 `security.md` 1절대로 확인한다. 시각이 unknown인 이벤트는 최근 24시간 판정과 시간 상관 분석에서 제외하고 확인 불가로 적는다.
- 이벤트는 한 줄의 알려진 패턴과 일치한 횟수다. 여러 패턴이 같은 줄에 맞을 수 있고, 알려지지 않은 오류는 세지 않는다. 이벤트가 없다는 것만으로 서비스 정상이나 침해 없음을 판정하지 않는다.
- 생산 명령(`tail`, `docker logs`, `journalctl`)과 함수를 **같은 원격 chk의 파이프라인**에 둔다. 생산 명령 실패·타임아웃·권한 오류가 있으면 요약이 0건이어도 확인 불가다. 파이프라인의 모든 종료 코드를 확인한다.
- 기존 함수가 없거나 파서가 실패하면 해당 로그 점검을 확인 불가로 둔다. 원문 출력으로 대체하지 않는다.
