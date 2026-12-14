# nginx · Apache · PHP · APCu · OPcache · 웹 응답

아래 명령은 모두 `ssh-runner.md`의 `chk` 블록 안에서 실행한다. `docker exec`는 컨테이너 안에도 `timeout`을 건다(`ssh-runner.md` 5절). HTTP는 환경 파일에 등록된 URL만 호출한다.

HTTP 본문은 원격에서 허용 필드만 추출한다. 본문을 그대로 출력하거나 파일에 저장하지 않는다. 필터를 적용할 수 없는 형식이면 확인 불가로 둔다.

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

<!-- test: apache-status -->
```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  curl -sS --connect-timeout 2 --max-time 4 '<status_url>' \
    | awk -F': *' 'NF == 2 && $1 == "ServerMPM" && $2 ~ /^(prefork|worker|event)$/ { print $1 ": " $2 } NF == 2 && $1 ~ /^(BusyWorkers|IdleWorkers|Total Accesses|Uptime)$/ && $2 ~ /^[0-9]+$/ { print $1 ": " $2 }' \
    || echo "[fail] $1 status pipestatus=${PIPESTATUS[*]}"
}
sample A
sleep 10
sample B
```

- 허용 필드가 없거나 필요한 필드가 잘못된 자료형이면 확인 불가다. 필터가 성공했다는 것만으로 측정 성공으로 보지 않는다.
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

로그 시간 범위 처리는 `security.md`의 "로그 시간 범위"를 따른다. `safe-output.md`의 `safe_log_summary` 함수를 원격 프리앰블에 정의하고 export한다.

**먼저 로그 경로가 실제 파일인지 확인한다.** 공식 `httpd`/`php:*-apache` 이미지는 에러 로그가 `/dev/stderr`나 `/proc/self/fd/2`를 가리킨다. 이런 경로에 `tail`을 걸면 끝나지 않고 멈춘다.

```bash
docker exec <C> readlink -f <error_log>
```

`/dev/`나 `/proc/`로 풀리면 아래 `docker-logs` 방식으로 본다. 일반 파일일 때만:

```bash
docker exec <C> timeout 10 tail -n 5000 <error_log> | safe_log_summary
```

`error_log`가 `docker-logs`이거나 위에서 `/dev/`·`/proc/`로 풀렸으면:

```bash
docker logs --timestamps --since 24h --tail 5000 <C> 2>&1 | safe_log_summary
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
ps -eo pid,ppid,user,etime,comm | awk 'NR == 1 || $5 ~ /^php-fpm/'
```

pool 설정은 FPM이 읽는 `*.conf`에서 주요 값만 디렉터리별로 뽑는다(컨테이너 안이면 `docker exec <C> timeout 10 sh -c '...'`):

<!-- test: fpm-pool-settings -->
```bash
for d in /etc/php /etc/php-fpm.d /etc/opt/rh/rh-php*/php-fpm.d /etc/opt/remi/php*/php-fpm.d /usr/local/etc/php-fpm.d; do
  [ -d "$d" ] || continue
  echo "[dir] $d"
  grep -RnE --include='*.conf' '^\s*(pm|pm\.max_children|pm\.start_servers|pm\.min_spare_servers|pm\.max_spare_servers|pm\.max_requests|request_terminate_timeout|slowlog)\s*=' "$d"
done
```

- 없는 디렉터리는 건너뛴다. `[dir]` 줄이 하나도 없으면 FPM 설정은 확인 불가다. `php-fpm.conf`의 `include`가 다른 곳을 가리키면 그 디렉터리를 목록에 더한다.
- `www.conf.orig-날짜` 같은 백업 파일은 FPM이 읽지 않으므로 `*.conf`만 본다.
- 기본 PHP와 SCL·Remi PHP가 함께 설치된 서버에서는 pool이 디렉터리마다 따로 나온다. 실행 중인 서비스(`systemctl is-active <서비스>` 또는 `service <서비스> status`)와 대조해서 실제로 도는 쪽만 판정한다. 멈춘 쪽은 비고에만 적는다.
- `pm.max_children` × PHP 프로세스 메모리가 남은 메모리보다 크면 비고에 적는다.

- FPM 에러 로그에서 `server reached pm.max_children` 또는 `seems busy`가 최근 24시간 내에 반복되면 워커 포화 기준으로 🟡 주의 또는 🔴 위험 후보로 판정한다(시각·건수만 확인).

## 4. APCu · OPcache (standard 이상)

`cache_url`이 있을 때만 조회한다. 없으면 두 항목 모두 확인 불가(사유: 웹 상태 URL 없음).

수집하는 값(버전마다 없는 필드는 확인 불가):

| 구분 | 필드 |
|---|---|
| APCu | `start_time`, `mem_size`, `avail_mem`(sma), `num_hits`, `num_misses`, `expunges` |
| OPcache | `start_time`, `last_restart_time`, `cache_full`, `opcache_hit_rate`, `hits`, `misses`, `oom_restarts`, `hash_restarts`, `manual_restarts`, `used_memory`, `free_memory` |

- 캐시 키 목록, 저장된 값은 수집하지 않는다(`apcu_cache_info()`의 `cache_list` 등).
- URL이 등록됐다는 것만으로 응답 전체가 안전한 것은 아니다. 환경 파일의 `cache_response_schema`가 `ai-devops-cache-v1`일 때만 조회한다. 이 형식은 한 줄에 `키: 값` 하나이고, 키는 위 표의 필드 앞에 `apcu_`·`opcache_`를 붙인 이름이다(예: `apcu_num_hits: 123`, `opcache_cache_full: false`).
- 응답은 아래 필터를 거친 것만 받는다. 허용한 키이면서 값이 숫자(`cache_full`은 `true`/`false`)인 줄만 남는다. `cache_list`, 캐시 값, HTML, 알 수 없는 키는 버려진다. 원문을 먼저 받아 형식을 추측하거나, 필터 결과가 비었다고 raw curl로 다시 받지 않는다.

<!-- test: cache-status -->
```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  curl -sS --connect-timeout 2 --max-time 4 '<cache_url>' \
    | awk -F': *' 'NF == 2 && $1 ~ /^(apcu_(start_time|mem_size|avail_mem|num_hits|num_misses|expunges)|opcache_(start_time|last_restart_time|opcache_hit_rate|hits|misses|oom_restarts|hash_restarts|manual_restarts|used_memory|free_memory))$/ && $2 ~ /^[0-9]+(\.[0-9]+)?$/ { print $1 ": " $2 } NF == 2 && $1 == "opcache_cache_full" && $2 ~ /^(true|false)$/ { print $1 ": " $2 }' \
    || echo "[fail] $1 cache pipestatus=${PIPESTATUS[*]}"
}
sample A
sleep 10
sample B
```

- `cache_response_schema`가 비었거나 다른 값이면 확인 불가(응답 형식 미등록)로 둔다. 필터 결과에 필요한 필드가 없으면 그 필드는 확인 불가다. 필터가 성공했다는 것만으로 측정 성공으로 보지 않는다.
- 상태 페이지는 운영자가 따로 만든다. 점검 중에 만들거나 켜지 않는다. 아래는 이 형식을 내보내는 페이지의 예다(컨테이너 안에서 127.0.0.1로만 열리게 둔다). 조치 제안에 그대로 쓸 수 있다.

```php
<?php
// ai-devops-cache-v1: 캐시 통계 숫자만 내보낸다. 키 목록·값은 내보내지 않는다.
header('Content-Type: text/plain');
if (function_exists('apcu_cache_info')) {
    $c = apcu_cache_info(true);
    $m = apcu_sma_info(true);
    foreach (array('start_time', 'mem_size', 'num_hits', 'num_misses', 'expunges') as $k) {
        if (isset($c[$k])) echo "apcu_$k: ", $c[$k], "\n";
    }
    if (isset($m['avail_mem'])) echo 'apcu_avail_mem: ', $m['avail_mem'], "\n";
}
if (function_exists('opcache_get_status') && ($o = opcache_get_status(false))) {
    echo 'opcache_cache_full: ', $o['cache_full'] ? 'true' : 'false', "\n";
    foreach (array('used_memory', 'free_memory') as $k) echo "opcache_$k: ", $o['memory_usage'][$k], "\n";
    foreach (array('start_time', 'last_restart_time', 'opcache_hit_rate', 'hits', 'misses', 'oom_restarts', 'hash_restarts', 'manual_restarts') as $k) {
        echo "opcache_$k: ", $o['opcache_statistics'][$k], "\n";
    }
}
```

- 한 chk 블록에서 10초 간격 두 표본을 받아 `expunges`, restart 카운터, hits/misses 증가량을 구한다. 표본마다 시각과 종료 코드를 기록한다. 2.2절 `status_url` 표본과 같은 블록에 넣어도 된다.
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

<!-- test: http-status-counts -->
```bash
tail -n 20000 /var/log/nginx/access.log | awk '$9 ~ /^[1-5][0-9][0-9]$/ {print $9}' | sort | uniq -c | sort -rn | head
```

- 로그 형식이 기본(combined)과 다르면 상태 코드 위치가 달라진다. 운영자가 제공한 형식으로 컬럼을 정한다. 형식을 알아내려고 요청·인증정보가 있는 원문 줄을 출력하지 않는다. 형식을 확인할 수 없으면 확인 불가다.
- 분모(같은 구간 전체 요청 수)와 실제 시간 범위(첫 줄·마지막 줄 시각)를 함께 적는다.
- 4xx는 봇 차단, 사용자 오류가 섞이므로 5xx를 우선 본다.

### 5.2 인증서 만료 (standard 이상)

로컬 파일이 있으면 네트워크 없이 **만료일만** 읽는다. 이 결과로 실제 서비스의 인증서, 호스트명 일치나 신뢰 체인이 정상이라고 판정하지 않는다:

```bash
openssl x509 -noout -enddate -subject -in '<cert_file>'
```

승인된 TLS 도메인에 네트워크 점검을 할 때는 신뢰 체인과 호스트명을 검증한다. 로컬 파일의 만료일과 별도 항목으로 보고한다:

<!-- test: tls-verification -->
```bash
echo | timeout 6 openssl s_client -connect '<도메인>:443' -servername '<도메인>' \
  -verify_return_error -verify_hostname '<도메인>' | openssl x509 -noout -enddate
```

- chk의 `[pipestatus]`를 **전부** 확인한다. `echo`, `timeout openssl s_client`, `openssl x509`가 모두 성공한 경우에만 검증 성공이다. 만료일이 출력되거나 마지막 x509가 성공해도 s_client 실패를 무시하지 않는다. stderr의 검증 오류를 숨기지 않는다.
- 자체 서명·신뢰 체인 오류, 호스트명 불일치, 만료 등 **실제 검증 실패**는 위험으로 적는다. 사설 CA가 필요한 환경에서는 승인된 CA 파일로 검증해야 하며, 점검 호스트의 신뢰 저장소 미구성은 확인 불가로 구분한다.
- timeout(124/137), 접속 실패, OpenSSL 없음, `-verify_hostname` 등 옵션 미지원은 확인 불가다. 옵션을 빼거나 검증을 끄고 재시도하지 않는다.
- 만료일은 30일 이하 주의, 7일 이하 위험 후보, 이미 만료됐으면 위험이다. 로컬 파일만 확인했으면 네트워크 TLS 검증은 미점검으로 명시한다.
