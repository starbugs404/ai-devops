# 환경 정보 템플릿

> **이 파일은 템플릿이다. 여기에 실제 값을 쓰지 않는다.** 작업 폴더(Claude Code를 실행한 폴더) 맨 위에 `server-env.md`로 복사해서 채운다. 스킬 폴더 안의 파일은 스킬이 동기화되면 덮어써지고, 스킬을 공유하면 함께 퍼진다.
> 상태 점검(quick/standard/deep)과 환경 조사(inventory/plan/compare)가 같은 `server-env.md`를 읽는다.

점검 전에 환경 파일(`server-env.md`)을 읽는다. 값이 있으면 다시 묻지 않는다. 비어 있는(`TODO`) 항목과 관련된 점검은 확인 불가 또는 미점검으로 처리한다.

> 비밀번호, 키, 토큰은 이 파일에 쓰지 않는다. DB는 인증 파일 경로만 적는다.

## 공통 정책

```yaml
PEAK_HOURS: TODO            # 예: "19:00-02:00 Asia/Seoul" (끝이 시작보다 이르면 자정을 넘김). 이 시간 안이면 항상 quick. 비어 있으면 점검 때마다 피크인지 묻고, 답을 못 받으면 quick
DEEP_ALLOWED_HOURS: TODO    # 예: "03:00-07:00 Asia/Seoul". deep은 이 시간 안에서만, 밖이면 standard로 낮춤. 비어 있으면 deep 전에 묻는다
ALLOW_CONFIG_TEST: no       # yes일 때만 nginx -t / apachectl -t / -M / -V 실행
HISTORY_DIR: none           # 점검 요약을 저장할 로컬 PC 경로(예: D:\devops\health-history, 상대 경로는 작업 폴더 기준). 서버에는 저장하지 않음. none이면 저장 안 함
AUDIT_OUTPUT_DIR: none      # 환경 조사 산출물 저장 위치. Claude Code를 조사 대상 서버에서 직접 실행할 때만 쓴다(원격 조사는 작업 폴더의 server-audit/). none이면 응답으로만 제공
TIMEZONE: Asia/Seoul
```

## 서버 목록

서버마다 블록 하나씩 적는다. 여기에 없는 서버는 점검하지 않는다.

```yaml
- host: TODO               # SSH 호스트명 또는 별칭
  role: web                # web | db-primary | db-replica | batch ...
  containers:              # 이 서버에 있어야 할 컨테이너 (중지된 것까지 대조용)
    - name: TODO
      kind: apache
      status_url: TODO     # 이 컨테이너의 mod_status ?auto URL (예: http://127.0.0.1:8081/server-status?auto)
      cache_url: TODO      # APCu/OPcache 상태 URL (예: http://127.0.0.1:8081/apcu-status)
      cache_response_schema: TODO # cache_url 응답 형식. ai-devops-cache-v1만 지원(web-php.md 4절). 그 밖의 값이면 캐시 점검은 확인 불가
      error_log: TODO      # 컨테이너 안 경로 또는 "docker-logs"
  nginx:
    error_log: /var/log/nginx/error.log
    access_log: /var/log/nginx/access.log
  health_urls: []          # 부작용 없는 헬스 체크 URL만
  cert_files: []           # 로컬 인증서 파일 경로 (만료일 확인용)
  upload_dirs: []          # deep 모드 파일 검사 대상
  web_roots: []
  exec_extensions: [php, phtml, phar, php5, php7, pht]
  expected_external: []    # 허용된 외부 연결 (호스트:포트 또는 CIDR)
  expected_web_children: [] # 웹 사용자 자식으로 정상인 프로세스 (예: convert, ffmpeg)
  deploy_log: TODO         # 배포 기록 위치 (예: SVN 로그 조회 방법)
```

## DB

```yaml
- host: TODO
  role: primary            # primary | replica
  auth_file: TODO          # --defaults-extra-file 경로 (읽기 전용 점검 계정 권장). SSH 계정의 ~/.my.cnf도 여기 적었을 때만 씀
  version: TODO            # 비어 있으면 SELECT VERSION()으로 확인
  channels: []             # 다중 복제 채널 이름
  target_delay_sec: 0      # 의도적 지연 복제면 목표값
  schemas_for_size: []     # deep 모드 테이블 크기·느린 쿼리 패턴 조회 대상 스키마
  slow_log: TODO           # slow log 파일의 호스트 경로 (컨테이너 볼륨이면 호스트 쪽 경로). 비어 있으면 DB의 @@slow_query_log_file로 찾는다
```

권장 점검 계정 권한: `PROCESS`, `REPLICATION CLIENT`, `performance_schema`·`information_schema` 조회. 쓰기 권한은 주지 않는다.

## 서비스별 임계값 (선택)

기본값과 다르게 쓰고 싶은 항목만 적는다. 여기 적은 값은 보고서에 "운영자 지정"으로 표시된다.

```yaml
thresholds:
  disk_warn_pct: 80
  disk_crit_pct: 90
  response_ms:             # 도메인별 SLO. 없으면 응답 시간은 수치만 기록
    # example.com: { warn: 800, crit: 2000 }
```

## 참고 메모 (운영자가 확인한 사실만)

- (서버에 대해 직접 확인한 사실을 적는다. 예: 로그 회전이 컨테이너에 신호를 보내는 구조인지, 상태 URL이 있는 서버와 없는 서버)
