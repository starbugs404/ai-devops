# nginx · Apache · PHP · APCu · OPcache · 웹 응답

아래 명령은 모두 `ssh-runner.md`의 `chk` 블록 안에서 실행한다. `docker exec`는 컨테이너 안에도 `timeout`을 건다(`ssh-runner.md` 5절). HTTP는 환경 파일에 등록된 URL만 호출한다.

공통 curl 옵션 (응답은 파일로 저장하지 않고 파이프로만 처리):

```bash
curl -sS --connect-timeout 2 --max-time 4 '<등록된 URL>'
```

## 1. nginx (quick 이상)

```bash
systemctl is-active nginx 2>&1 || pgrep -c nginx
ps -o pid,etime,comm -C nginx | head -5
```

- 서비스 상태 정상은 "프로세스 기준"이라고 적는다. HTTP 응답은 5번 항목에서 따로 판정한다.
- `nginx -t`는 `ALLOW_CONFIG_TEST=yes`일 때만 실행한다.

## 2. Apache (컨테이너별)

### 2.1 MPM과 유효 설정 (standard 이상)

`apachectl -M`/`-V` 대신 설정 파일을 읽는다(읽기만 함).

```bash
# Debian 계열 (php:*-apache 이미지 포함)
docker exec <C> timeout 10 sh -c 'ls /etc/apache2/mods-enabled/ 2>/dev/null | grep -E "^mpm_|^php"'
docker exec <C> timeout 10 sh -c 'cat /etc/apache2/mods-enabled/mpm_*.conf 2>/dev/null | grep -vE "^\s*(#|$)"'
# RHEL 계열
docker exec <C> timeout 10 sh -c 'grep -hE "^\s*LoadModule\s+mpm_" /etc/httpd/conf.modules.d/*.conf 2>/dev/null'
# 공식 httpd 이미지
docker exec <C> timeout 10 sh -c 'grep -hE "^\s*LoadModule\s+mpm_" /usr/local/apache2/conf/httpd.conf 2>/dev/null'
# 공통: 지시어 위치 확인
docker exec <C> timeout 10 sh -c 'grep -RnE "^\s*(MaxRequestWorkers|MaxClients|ServerLimit|ThreadsPerChild|ThreadLimit|StartServers)\b" /etc/apache2 /etc/httpd /usr/local/apache2/conf 2>/dev/null'
```

여기서 `2>/dev/null`은 배포판마다 없는 경로를 함께 찾느라 생기는 "파일 없음"을 지우는 용도다. 세 계열 모두 아무것도 안 나오면 MPM은 확인 불가다.

- Apache 2.2는 `MaxClients`, 2.4는 `MaxRequestWorkers`다(2.4에서도 `MaxClients`는 별칭으로 인정됨).
- 같은 지시어가 여러 파일에 있으면 **어느 값이 적용되는지 grep만으로 확정할 수 없다.** 이때 유효값은 "설정 파일 기준 추정"이라고 적고, 사용률 판정의 근거가 약하다고 밝힌다.
- 지시어가 없으면 컴파일 기본값이 적용된다(2.4 prefork 256, worker/event는 ServerLimit 16 × ThreadsPerChild 25 = 400). 이것도 "기본값 추정"으로 적는다.
- mod_status `?auto` 출력에 `ServerMPM` 줄이 있으면 그 값을 MPM으로 우선 쓴다.

### 2.2 워커 사용률 (standard 이상)

환경 파일의 해당 컨테이너 `status_url`이 있을 때만, 한 chk 블록에서 10초 간격 두 표본을 받는다(`ssh-runner.md` 4절):

```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  curl -sS --connect-timeout 2 --max-time 4 '<status_url>' \
    | grep -E '^(ServerMPM|BusyWorkers|IdleWorkers|Total Accesses|Uptime):' \
    || echo "[fail] $1 status pipestatus=${PIPESTATUS[*]}"
}
sample A
sleep 10
sample B
```

- 4절 `cache_url` 표본과 같은 블록에 넣으면 두 값의 측정 시각이 맞는다.
- 사용률 = BusyWorkers / 유효 MaxRequestWorkers.
- 두 표본 모두 기준을 넘을 때만 "두 표본 연속"이라고 적는다.
- 컨테이너마다 그 컨테이너의 상태 URL로만 본다. 호스트 nginx나 다른 컨테이너 응답으로 대신하지 않는다.
- `status_url`이 없거나 응답이 없으면 **워커 사용률은 확인 불가**다. 이때 프로세스 수는 참고값으로만 적는다:

```bash
docker exec <C> timeout 10 ps -e -o comm= | grep -cE '^(apache2|httpd)$'
```

  세는 것(`grep -c`)은 호스트에서 한다. 컨테이너 안에서 `sh -c '... | grep -c'`로 세면 `ps`가 없을 때도 `0`이 나와 "프로세스 0개"와 구분되지 않는다. `[pipestatus]` 첫 값이 0이 아니면(슬림 이미지라 `ps`나 `timeout` 없음 등) 호스트에서 `docker top <C> -eo comm | grep -cE '^(apache2|httpd)$'`로 센다.
  worker/event MPM에서는 프로세스 하나가 여러 스레드를 가지므로 이 값을 사용률로 바꾸지 않는다.

- 상태 페이지를 켜지 않는다.

### 2.3 워커 포화 로그 (standard 이상)

로그 시간 범위 처리는 `security.md`의 "로그 시간 범위"를 따른다.

**먼저 로그 경로가 실제 파일인지 확인한다.** 공식 `httpd`/`php:*-apache` 이미지는 에러 로그가 `/dev/stderr`나 `/proc/self/fd/2`를 가리킨다. 이런 경로에 `tail`을 걸면 끝나지 않고 멈춘다.

```bash
docker exec <C> readlink -f <error_log>
```

`/dev/`나 `/proc/`로 풀리면 아래 `docker-logs` 방식으로 본다. 일반 파일일 때만:

```bash
docker exec <C> timeout 10 tail -n 5000 <error_log> | grep -E 'MaxRequestWorkers|server reached MaxClients|Segmentation fault|child pid .* exit signal'
```

`error_log`가 `docker-logs`이거나 위에서 `/dev/`·`/proc/`로 풀렸으면:

```bash
docker logs --since 24h --tail 5000 <C> 2>&1 | grep -E 'MaxRequestWorkers|MaxClients|Segmentation fault'
```

`docker logs`는 컨테이너의 stderr를 stderr로 내보내므로 `2>&1`이 필요하다. 컨테이너 없음 같은 docker 자체 오류는 `[pipestatus]` 첫 값으로 가린다.

발생 시각을 5번 항목의 응답 지연, APCu 초기화 시각과 대조한다.

## 3. PHP (standard 이상)

- 웹 SAPI(mod_php)의 버전과 설정은 `cache_url` 응답에 포함되어 있으면 그 값을 쓴다.
- CLI 값은 **참고값**으로만 적는다. mod_php와 다른 ini를 읽을 수 있다.

```bash
docker exec <C> timeout 10 php -v | head -1
docker exec <C> timeout 10 php -r 'foreach (array("memory_limit","post_max_size","upload_max_filesize","max_execution_time","opcache.enable","apc.shm_size") as $k) echo $k, "=", var_export(ini_get($k), true), PHP_EOL;'
```

  `ini_get`은 확장이 없으면 `false`를 돌려준다. 이것을 0이나 "꺼짐"으로 바꾸지 말고 "확장 없음 또는 확인 불가"로 적는다.
- PHP 버전이 EOL이면 지원 정책 확인 후 "보안 주의"로 따로 적는다.

### 3.1 PHP-FPM (해당 환경일 때, standard 이상)

Apache `mod_php` 대신 PHP-FPM을 쓰는 서버 또는 컨테이너에서는 프로세스와 pool 설정을 함께 본다.

```bash
# 호스트 프로세스 확인 (quick 이상)
ps -eo pid,user,etime,comm | awk '$4 ~ /^php-fpm/'
# pool 주요 설정만 추출 (컨테이너 안이면 docker exec <C> timeout 10 sh -c '...')
# 2>/dev/null은 배포판마다 없는 경로를 지우는 용도다. 세 경로 모두 없으면 FPM 설정 확인 불가
grep -RnE '^\s*(pm|pm\.max_children|pm\.start_servers|pm\.min_spare_servers|pm\.max_spare_servers|pm\.max_requests|request_terminate_timeout|slowlog)\s*=' /etc/php* /etc/php-fpm* /usr/local/etc/php-fpm* 2>/dev/null
```

- FPM 에러 로그에서 `server reached pm.max_children` 또는 `seems busy`가 최근 24시간 내에 반복되면 워커 포화 기준으로 🟡 주의 또는 🔴 위험 후보로 판정한다(시각·건수만 확인).

## 4. APCu · OPcache (standard 이상)

`cache_url`이 있을 때만 조회한다. 없으면 두 항목 모두 확인 불가(사유: 웹 상태 URL 없음).

수집하는 값(버전마다 없는 필드는 확인 불가):

| 구분 | 필드 |
|---|---|
| APCu | `start_time`, `mem_size`, `avail_mem`(sma), `num_hits`, `num_misses`, `expunges` |
| OPcache | `start_time`, `last_restart_time`, `cache_full`, `opcache_hit_rate`, `hits`, `misses`, `oom_restarts`, `hash_restarts`, `manual_restarts`, `used_memory`, `free_memory` |

- 캐시 키 목록, 저장된 값은 수집하지 않는다(`apcu_cache_info()`의 `cache_list` 등).
- 한 chk 블록에서 10초 간격 두 표본을 받아 `expunges`, restart 카운터, hits/misses 증가량을 구한다. 2.2절 `status_url` 표본과 같은 블록에 넣어도 된다:

```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  curl -sS --connect-timeout 2 --max-time 4 '<cache_url>' || echo "[fail] $1 cache rc=$?"
}
sample A
sleep 10
sample B
```
- 두 표본의 `start_time`이 다르면 그 사이 초기화된 것이다. 증가량을 계산하지 않고 "측정 중 초기화"로 적는다.
- 카운터가 줄어들면 초기화로 보고 증가량을 계산하지 않는다.
- 이전 실행 기록과 비교할 때는 같은 컨테이너, 같은 `start_time`인지 확인한다. 다르면 "이전 표본 이후 초기화됨(시각)"으로 적는다.
- `start_time`을 다음과 대조한다: 컨테이너 `started`, Apache 에러 로그의 `resuming normal operations`/`SIGUSR1`/`graceful` 시각, logrotate 실행 시각, 배포 시각. graceful이 언제나 캐시를 비운다고 가정하지 않고, 시각이 맞는지로 판단한다.
- OPcache hit rate는 `start_time`으로부터 충분히 지났을 때만(기본 30분 이상, 요청 수 충분) 판정한다. 그 전이면 "워밍업 중"으로 적고 판정하지 않는다.

## 5. 웹 응답 (quick 이상)

`health_urls`에 등록된 URL만:

```bash
curl -sS -o /dev/null --connect-timeout 2 --max-time 5 \
  -w 'code=%{http_code} connect=%{time_connect} ttfb=%{time_starttransfer} total=%{time_total}\n' \
  '<health_url>'
```

- 외부 도메인 경유(nginx → Apache)와 내부 백엔드 직접 호출 결과를 구분해서 적는다.
- 응답 시간은 환경 파일의 SLO가 있을 때만 판정한다. 없으면 수치만 적는다.
- 접근 로그와 지표에 이 요청이 남는다고 비고에 적는다.

### 5.1 HTTP 4xx/5xx 비율 (standard 이상)

이미 수집 중인 지표가 있으면 그것을 쓴다. 없으면 nginx 접근 로그 최근 구간에서만 계산한다:

```bash
tail -n 20000 /var/log/nginx/access.log | awk '{print $9}' | sort | uniq -c | sort -rn | head
```

- 로그 형식이 기본(combined)과 다르면 상태 코드 위치가 달라진다. 첫 줄 형식을 확인한 뒤 컬럼을 정한다.
- 분모(같은 구간 전체 요청 수)와 실제 시간 범위(첫 줄·마지막 줄 시각)를 함께 적는다.
- 4xx는 봇 차단, 사용자 오류가 섞이므로 5xx를 우선 본다.

### 5.2 인증서 만료 (standard 이상)

로컬 파일이 있으면 네트워크 없이 읽는다:

```bash
openssl x509 -noout -enddate -subject -in '<cert_file>'
```

로컬 파일이 없고 도메인만 등록돼 있으면:

```bash
echo | timeout 6 openssl s_client -connect '<도메인>:443' -servername '<도메인>' 2>/dev/null | openssl x509 -noout -enddate
```

남은 일수를 계산해 30일 이하 주의, 7일 이하 위험 후보로 판정한다. 이미 만료됐거나 체인 검증이 실패하면 위험이다.
