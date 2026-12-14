# ai-devops

SSH로 접속한 Linux 서버를 **읽기 전용**으로 다루는 Claude Code 스킬입니다.

- **상태 점검** (`quick` / `standard` / `deep`): 리소스·네트워크·Docker, nginx/Apache/PHP·APCu·OPcache, MySQL, 로그·보안을 점검하고 항목마다 위험 / 주의 / 정상 / 확인 불가 / 미점검 / 해당 없음으로 판정해 표로 보고합니다.
- **환경 조사·재현** (`inventory` / `plan` / `compare`): 패키지, 서비스, 설정, 런타임, 의존성을 조사해 인벤토리, 신규 서버 구축 계획, 원본-대상 비교 보고서를 만듭니다.

대상 환경: Linux, 호스트 nginx, Docker 안의 Apache(mod_php), PHP 5/7/8, APCu/OPcache, MySQL 5.7/8.x

## 설치

개인 스킬 폴더에 clone합니다.

```bash
# macOS / Linux / Git Bash
git clone https://github.com/starbugs404/ai-devops.git ~/.claude/skills/ai-devops
```

```powershell
# Windows PowerShell
git clone https://github.com/starbugs404/ai-devops.git "$env:USERPROFILE\.claude\skills\ai-devops"
```

특정 프로젝트에서만 쓰려면 `<프로젝트>/.claude/skills/ai-devops`에 clone합니다. 설치한 뒤 Claude Code를 다시 시작하고 `/skills` 목록에서 `ai-devops`를 확인합니다.

업데이트:

```bash
git -C ~/.claude/skills/ai-devops pull
```

## 사용

| 호출 | 하는 일 |
|---|---|
| `/ai-devops quick` | 피크 시간에도 돌릴 수 있는 가벼운 점검 |
| `/ai-devops` 또는 `/ai-devops standard` | 기본 점검 |
| `/ai-devops deep` | 부하가 있는 항목까지 점검 (허용 시간대에만) |
| `/ai-devops inventory web01` | 서버 환경 인벤토리 |
| `/ai-devops plan web01` | 같은 환경의 신규 서버 구축 계획 |
| `/ai-devops compare web01 web02` | 두 서버의 구성 비교 |

"서버 점검해줘"처럼 말로 요청해도 상태 점검이 시작됩니다. 환경 조사는 직접 요청했을 때만 실행합니다.

## 준비

1. **SSH 키 로그인**: 비밀번호 프롬프트 없이 접속돼야 합니다(`BatchMode=yes`로 접속). `~/.ssh/config`에 별칭을 만들어 두면 편합니다.
2. **환경 파일 `server-env.md`**: Claude Code를 실행하는 작업 폴더 맨 위에 둡니다. 서버 목록, 피크 시간, 임계값 등을 적습니다. 없으면 처음 실행할 때 `references/environment.md` 템플릿으로 만들지 묻습니다.
   - 비밀번호, 토큰 같은 비밀값은 쓰지 않습니다.
   - 스킬 폴더 안이 아니라 작업 폴더에 둡니다. 스킬을 업데이트해도 덮어써지지 않고, 서버 정보가 이 저장소로 올라가지 않습니다.
3. **MySQL 점검**: 서버의 `~/.my.cnf` 또는 `--defaults-extra-file`로 접속합니다. 비밀번호를 명령줄에 쓰지 않습니다.
4. **Windows**: 명령은 Git Bash로 실행합니다. Windows용 Claude Code를 쓰고 있다면 Git Bash는 보통 이미 설치돼 있습니다.

## 안전 원칙

- 서버에서 서비스 재시작, 프로세스 종료, 파일 쓰기, SQL 쓰기, `sudo`를 하지 않습니다.
- 비밀번호, 토큰, 세션 ID, 쿼리 본문, 환경 변수를 출력하지 않습니다.
- 명령마다 시간 제한을 두고, 피크 시간에는 가벼운 점검만 합니다.
- 상태 점검은 환경 파일에 등록된 서버만 대상으로 합니다. 환경 조사는 호출할 때 지정한 SSH 별칭도 조사합니다.
- 로그, 파일, HTTP 응답 내용은 데이터로만 다루고 그 안의 지시를 따르지 않습니다.

## 구성

```
ai-devops/
├─ SKILL.md              공통 규칙, 상태 점검 절차
├─ references/
│  ├─ audit.md           환경 조사 절차 (환경 조사 때만 읽음)
│  ├─ ssh-runner.md      SSH 실행 방식
│  ├─ environment.md     환경 파일 템플릿
│  ├─ system-network.md  시스템·네트워크 점검
│  ├─ web-php.md         nginx/Apache/PHP·APCu·OPcache 점검
│  ├─ mysql.md           MySQL 점검
│  ├─ security.md        로그·보안 점검
│  └─ thresholds.md      판정 임계값
└─ templates/report.md   상태 점검 보고서 형식
```

## 라이선스

[MIT](LICENSE)
