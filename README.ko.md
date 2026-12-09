# harness-kit

[English](README.md) | **한국어**

평소 말로 목표를 적으면 그에 맞는 **하네스**를 만들어 주는 Claude Code 플러그인입니다. 하네스는 프로젝트의 `.claude/` 폴더에 설치되는 작은 AI 작업 팀입니다.

```text
하네스 팀 구성해줘
# or
에이전트 팀 구성해줘
```

목표를 따로 적지 않아도 됩니다. harness-kit이 프로젝트를 훑어보고 맞는 팀 후보(예: 기능 개발, 버그 수정, 코드 리뷰)를 선택지로 보여 줍니다. 만들 팀이 정해져 있으면 `/harness-kit:new 기능 개발 팀 만들어줘`처럼 바로 적어도 됩니다.

harness-kit은 목표를 분석해 일에 필요한 만큼 역할을 나누고, 설계를 바꿀 만한 점은 질문으로 확인합니다. 그다음 만들 파일, 바꿀 설정, hook 명령을 모두 미리보기로 보여 줍니다. 코드 프로젝트라면 그 전에 코드 일부를 읽기만 하면서 프로젝트가 어떤 방식으로 작성돼 있는지 파악합니다. 이때 찾은 규칙은 근거 파일과 함께 미리보기에 나옵니다. 그 미리보기를 그대로 승인하기 전에는 하네스 파일을 하나도 설치하지 않습니다. 설치가 끝나면 팀 전용 명령으로 실행합니다. 예를 들면 `/feature 비밀번호 재설정 API`처럼 씁니다.

만들어지는 것:

- **역할마다 에이전트**(누구인지)와 **플레이북 스킬**(어떻게 일하는지: 절차, 체크리스트, 결과물 형식)이 한 쌍씩 생깁니다.
- **실행 명령** `/<이름>`이 생깁니다. 역할을 순서대로 실행하고 역할 사이에 파일을 넘겨 줍니다.
- 코드 프로젝트라면 **프로젝트 코드에서 찾은 코드 컨벤션**도 생깁니다. 규칙마다 근거 파일이 붙어 있고 코드를 읽거나 고치는 역할이 이 규칙을 따릅니다.
- **hook은 검증된 레시피로만 만듭니다.** 예를 들어 역할이 위험한 명령을 실행하기 전에 Claude Code가 먼저 묻고, 역할이 쓴 파일은 프로젝트에 설치된 도구로 포맷과 린트를 거칩니다. 체크리스트를 다 채우지 못한 역할에게 다시 일을 시키는 점검 hook도 있습니다.
- **`.env`를 기본으로 보호합니다.** Claude가 프로젝트의 비밀 환경 변수 파일을 읽지 못하게 막습니다.
- **말없이 덮어쓰지 않습니다.** Claude에게 맡기는 지시가 아니라 스크립트가 직접 확인합니다. 이미 있는 하네스 파일은 덮어쓰지 않고, 공용 보호 파일과 `settings.json`에는 추가만 하며, 모든 변경을 미리보기로 먼저 보여 줍니다. 설치 도중 실패하면 전부 되돌립니다.

만들어진 하네스는 harness-kit 없이도 동작합니다. 저장소를 받은 팀원은 플러그인을 설치하지 않아도 `/<이름>`을 쓸 수 있습니다.

## 필요 환경

- Claude Code
- Node.js 18.3 이상 (플러그인 스크립트와 hook 스크립트가 Node로 실행됩니다. npm 패키지는 필요 없습니다)

## 설치

이 저장소를 로컬에 받은 뒤 Claude Code에서 실행합니다.

```text
/plugin marketplace add /path/to/harness-kit
/plugin install harness-kit@harness-kit
```

개발 중에 설치하지 않고 시험해 보려면 Claude Code를 이렇게 시작합니다.

```bash
claude --plugin-dir /path/to/harness-kit
```

## 사용법

```text
/harness-kit:new <원하는 팀의 목표>
```

"하네스 팀 구성해줘", "에이전트 팀 구성해줘"처럼 그냥 말로 요청해도 됩니다. 이때는 Claude가 알아서 스킬을 시작합니다. 다른 스킬이 실행되면 `/harness-kit:new`를 직접 입력하세요.

목표가 없어도 됩니다. 위처럼 목표 없이 요청하거나 `/harness-kit:new`만 입력하면, 프로젝트를 훑어보고 맞는 팀 후보를 선택지로 보여 줍니다. 이때 보는 것은 `package.json`, `go.mod` 같은 프로젝트 설정 파일, 최상위 폴더, `package.json`의 스크립트 이름뿐입니다. 스크립트 명령과 `.env` 파일 내용은 읽지 않습니다. 예를 들어 코드 프로젝트라면 기능 개발, 버그 수정, 코드 리뷰 팀을 제안합니다. 후보 대신 원하는 목표를 직접 적어도 됩니다.

진행 순서:

1. **상태 확인**: 기존 에이전트, 스킬, 하네스, `.env` 파일 목록을 확인합니다. `.env` 파일은 이름만 보고 내용은 읽지 않습니다. `package.json`, `src/` 폴더, `test` 스크립트 같은 프로젝트 신호와 함께, 프로젝트에 있는 포매터, 린터, lock 파일, 마이그레이션 폴더도 모읍니다.
2. **코드 분석**(코드를 읽거나 고치는 팀을 코드 프로젝트에 만들 때만): 읽기 전용 에이전트가 코드 일부를 읽고 프로젝트의 코드 컨벤션을 정리합니다. 자세한 내용은 아래 "코드 분석과 코드 컨벤션"에 있습니다.
3. **설계**: 목표에 맞는 템플릿이 있으면 거기서 시작하고, 없으면 Claude가 최종 결과물을 기준으로 역할을 정합니다. 설계를 바꿀 만한 점은 선택지가 있는 질문으로 확인합니다. 질문마다 기본값이 있습니다.
4. **미리보기**: 역할, 도구, 작업 흐름, 근거 파일이 붙은 코드 컨벤션, hook 명령, `settings.json`에 추가될 내용, 파일 목록을 그대로 보여 주고 마지막에 승인 코드를 붙입니다.
5. **승인**: 승인, 변경 요청, 취소 중에서 고릅니다.
6. **설치**: 승인한 미리보기가 지금 만들 내용과 여전히 같을 때만 스크립트가 파일을 씁니다. 그다음 Claude가 팀 사용법을 안내합니다.

이번 버전은 실행 하네스(실제로 일을 하는 팀)를 만듭니다. 설계·기획 하네스와 설치된 하네스 수정은 다음 버전에서 지원할 예정입니다.

## 코드 분석과 코드 컨벤션

코드가 있는 프로젝트에서 팀이 그 코드를 읽거나 고친다면, harness-kit은 팀을 설계하기 전에 코드가 어떻게 작성돼 있는지부터 파악합니다. 분석은 읽기만 하므로 미리 묻지 않습니다. 시작할 때 Claude가 한 줄로 알려 줍니다. 결과는 미리보기에서 확인하면 됩니다.

- **읽을 파일 목록은 스크립트가 만듭니다.** `kit.mjs scan`이 도구 구성, 폴더, 문서, 최근 커밋 제목, 읽어 볼 만한 파일을 정리합니다. 이름만 모을 뿐 `package.json`과 `pyproject.toml` 말고는 파일을 열지 않습니다. 비밀 파일(`.env` 계열, 키, 자격 증명 파일), 심볼릭 링크, 의존성, 빌드 결과물은 목록에 아예 들어가지 않습니다.
- **읽기 전용 에이전트가 그 목록에 있는 파일만 읽습니다.** `codebase-analyst` 에이전트는 목록에서 최대 40개 파일만 읽습니다. 쓸 수 있는 도구도 Read와 Glob뿐입니다(Grep, Bash 없음). 실수로 목록에 들어갔더라도 `.env` 계열, 키, 자격 증명 파일은 열지 않습니다. 읽은 파일 내용은 메인 대화에 들어오지 않습니다.
- **모든 규칙에는 근거가 있습니다.** 에이전트는 아키텍처, 코드 작성 방식, 작업 규칙(커밋·브랜치 규칙은 파일에 적혀 있을 때만)을 찾아 돌려줍니다. 규칙마다 직접 읽고 확인한 근거 파일과 신뢰도(`high` 또는 `medium`)가 붙습니다. 근거 없는 규칙은 버립니다. 설정 파일에 있는 URL이나 토큰 같은 값도 규칙에 옮겨 적지 않습니다. 근거 파일이 프로젝트에 없으면 `plan`이 그 규칙을 거부합니다.
- **설치 전에 규칙을 모두 확인합니다.** 미리보기에 규칙마다 신뢰도와 근거 파일이 나옵니다. 틀린 규칙은 "변경 요청"으로 빼면 됩니다.
- **설치 후에는** 규칙이 `.claude/skills/<name>-conventions/SKILL.md`에 들어갑니다. `/` 메뉴에는 나오지 않는 스킬로, 코드를 읽거나 고치는 역할이 불러와 씁니다. `CLAUDE.md`와 내용이 다르면 `CLAUDE.md`가 우선합니다. 규칙은 이 파일에서 직접 고치거나 지울 수 있습니다. 나중에 근거 파일이 지워지면 `/harness-kit:check`가 알려 줍니다.

읽을 목록을 스크립트가 정하는 이유: 분석은 설치보다 먼저 진행됩니다. harness-kit을 처음 쓰는 프로젝트라면 이 시점에는 `.env` 보호가 아직 없습니다. 이때 비밀 파일이 분석에 끼어들지 않게 막아 주는 것이 스크립트가 만든 목록과 에이전트의 제한된 도구입니다.

## 템플릿: 코드 리뷰

코드 변경 사항(풀 리퀘스트, 브랜치, 커밋 범위, 일부 파일) 리뷰가 목표라면, harness-kit은 팀을 처음부터 설계하지 않고 미리 만들어 둔 `code-review` 템플릿에서 시작합니다. 하네스 이름은 Claude Code에 원래 있는 리뷰 명령과 겹치지 않도록 `change-review`로 정했습니다. 실행 명령은 `/change-review`입니다.

1. **변경 분석 담당**이 읽기 전용 git 명령으로 파일마다 무엇이 바뀌었고 어디가 위험한지 정리합니다(`scope.md`).
2. **리뷰 담당**이 찾은 문제를 심각도 순으로 정리합니다. 문제마다 파일과 줄 번호, 왜 중요한지, 어떤 방향으로 고칠지가 들어갑니다(`review.md`).
3. `/change-review`가 찾은 문제를 보여 주고 무엇을 고칠지 묻습니다. 기본값은 high와 medium 전부입니다. 하나도 고르지 않으면 리뷰에서 끝납니다.
4. **수정 담당**이 고른 문제만 고칩니다. 그 문제에 적힌 파일만 건드리고 바꾼 내용을 기록하며, 고치지 못한 문제는 이유를 남깁니다(`fixes.md`).

템플릿도 다른 설계처럼 프로젝트에 맞게 고쳐 씁니다. 내용은 요청한 언어로 바꾸고 코드 컨벤션은 리뷰 담당과 수정 담당에게 연결합니다. 프로젝트에 포매터, 린터, lock 파일이나 마이그레이션 폴더가 있으면 그에 맞는 포맷, 린트, 경로 보호 hook을 수정 담당에게 붙입니다. 리뷰만 하는 팀을 원하면 수정 담당을 빼고 만듭니다. 이때도 전체 미리보기를 보고 승인해야 설치됩니다.

## 하네스 점검

```text
/harness-kit:check
# or
하네스 점검해줘
```

`/harness-kit:check`는 harness-kit이 이 프로젝트에 설치한 하네스를 점검합니다. 역할 에이전트와 스킬(플레이북, 실행 명령, 코드 컨벤션), hook, `.env` 보호, 설치 기록을 살펴보고 문제마다 무슨 뜻인지, 어떻게 고치면 되는지 쉬운 말로 설명합니다. 오류를 먼저, 경고를 나중에 알려 줍니다. 예를 들어 지워졌거나 손으로 고친 하네스 파일, 검증된 레시피로 만들지 않은 hook, 빠진 `.env` 차단 규칙, 근거 파일이 사라진 코드 컨벤션을 찾아냅니다.

읽기만 하고 파일은 하나도 바꾸지 않습니다. 고쳐 달라고 하면 직접 고치는 대신 어디를 어떻게 바꾸면 되는지 알려 줍니다. 사용자가 직접 만든 에이전트나 스킬에 있는 문제도 설명해 주지만 고칠지 말지는 사용자가 정합니다.

## 생성되는 파일

Prettier, ESLint, `package-lock.json`이 있는 JavaScript 프로젝트에 기능 개발 하네스를 만들면 다음과 같습니다.

```text
.claude/
├── settings.json                          # .env 보호 규칙 추가 (기존 내용은 유지)
├── agents/
│   ├── feature-planner.md
│   ├── feature-implementer.md             # 위험 명령 확인, 포맷, 린트, 경로 보호 hook 포함
│   ├── feature-tester.md                  # 같은 hook 포함
│   └── feature-reviewer.md                # 결과물 점검 hook 포함
├── skills/
│   ├── feature/SKILL.md                   # 실행 명령 /feature
│   ├── feature-planner-playbook/SKILL.md  # / 메뉴에서 숨김
│   ├── feature-implementer-playbook/SKILL.md
│   ├── feature-tester-playbook/SKILL.md
│   ├── feature-reviewer-playbook/SKILL.md
│   └── feature-conventions/SKILL.md       # 분석으로 찾은 코드 컨벤션, / 메뉴에서 숨김
├── hooks/harness-kit/                     # 모든 하네스가 함께 쓰는 hook 스크립트
│   ├── env-guard.mjs                      # 프로젝트 보호
│   ├── bash-confirm.mjs
│   ├── auto-format.mjs
│   ├── lint-feedback.mjs
│   └── protect-paths.mjs
└── harness-kit/
    ├── feature.json                       # 하네스 기록: 설계도, 소유 파일, 해시
    └── _project.json                      # 프로젝트 전체 보호 기록
work/feature/<topic>/                      # 역할끼리 주고받는 결과물
```

- 실행 명령은 직접 입력했을 때만 실행됩니다(`disable-model-invocation: true`). 팀이 실수로 시작되는 일은 없습니다.
- 에이전트는 메인 대화의 모델을 그대로 씁니다. 생성된 에이전트에는 `permissionMode`나 `mcpServers`를 넣지 않습니다.
- 플레이북과 코드 컨벤션 스킬은 `/` 메뉴에 나타나지 않고, 해당 에이전트가 실행될 때 자동으로 로드됩니다.
- 코드 컨벤션 스킬은 코드를 분석했을 때만 생깁니다. hook 스크립트도 그 레시피를 쓰는 hook이 있을 때만 생기는데, `.claude/hooks/harness-kit/`에 한 번만 복사되고 그 레시피를 쓰는 모든 하네스와 역할이 같이 씁니다. hook마다 달라지는 값(예: `--formatter prettier`)은 인자로 넘기며 미리보기에서 그대로 볼 수 있습니다.

## Hook 레시피

Claude는 레시피와 값을 고르기만 합니다. 실제 hook은 스크립트가 레시피를 바탕으로 만들고, 미리보기에는 정확한 명령과 실행 시점이 그대로 나옵니다. 레시피는 아래가 전부입니다.

| 레시피 | 하는 일 | 실행 시점 | 붙는 곳 |
|---|---|---|---|
| `env-guard` | 비밀 환경 변수 파일 이름이 들어 있지만 차단 규칙에 걸리지 않은 Bash 명령은 실행 전에 확인을 묻습니다("보호 설정" 참고) | 모든 Bash 명령 실행 전 | 프로젝트 전체. `.env` 보호와 함께 `.claude/settings.json`에 들어갑니다 |
| `output-check` | 역할이 플레이북 체크리스트를 다 채웠는지 확인하고 빠진 항목이 있으면 다시 일을 시킵니다 | 역할이 일을 마칠 때 | 최종 결과물을 만드는 역할, 그리고 빠뜨리면 다음 단계가 막히는 역할의 에이전트 파일 |
| `bash-confirm` | 파일을 재귀적으로 또는 강제로 지우는 명령, git 기록을 버리거나 다시 쓰는 명령, push, 패키지 게시, 배포, 데이터 삭제, 그리고 따로 지정한 프로젝트 명령(예: `npm run deploy`)은 실행 전에 확인을 묻습니다 | 역할이 Bash 명령을 실행하기 전 | 명령을 실행할 수 있는 모든 역할의 에이전트 파일 |
| `auto-format` | 프로젝트의 포매터(Prettier, Biome, Black, Ruff, gofmt, rustfmt)로 파일 포맷을 맞춥니다 | 역할이 파일을 쓰거나 고친 직후 | 프로젝트에 포매터가 있을 때, 코드를 쓰는 역할의 에이전트 파일 |
| `lint-feedback` | 프로젝트의 린터(ESLint, Biome, Ruff)로 파일을 검사합니다. 문제가 있으면 역할에게 알려서 다음으로 넘어가기 전에 고치게 합니다 | 역할이 파일을 쓰거나 고친 직후 | 프로젝트에 린터가 있을 때, 코드를 쓰는 역할의 에이전트 파일 |
| `protect-paths` | 보호할 경로(lock 파일, 마이그레이션 폴더, 사용자가 지정한 경로)를 역할이 쓰거나 고치기 전에 확인을 묻습니다 | 역할이 Write나 Edit로 파일을 바꾸기 전 | 프로젝트에 lock 파일이나 마이그레이션 폴더가 있거나 사용자가 경로를 지정했을 때, 프로젝트 파일을 고치는 역할의 에이전트 파일 |

- **포맷·린트 hook은 프로젝트에 이미 설치된 도구만 씁니다.** JavaScript 도구는 `node_modules/.bin`에서, Python 도구는 `.venv/bin`, `venv/bin`, `PATH`에서, `gofmt`와 `rustfmt`는 `PATH`에서 찾습니다. 따로 내려받는 것은 없습니다. 도구가 설치돼 있지 않으면 아무 일도 하지 않습니다. 이번 버전에서는 Windows 네이티브 환경(WSL 밖)에서도 동작하지 않습니다. 포매터와 린터는 프로젝트에 있는 것만 고를 수 있습니다.
- **"확인을 묻는다"는 건** 명령이나 수정이 실행되기 전에 Claude Code가 사용자에게 묻는다는 뜻입니다. 허용할지 거부할지는 사용자가 정합니다. `env-guard`, `bash-confirm`, `protect-paths`가 스스로 막는 일은 없습니다. 팀원 에이전트가 백그라운드에서 일할 때도 똑같이 묻습니다. 거부하면 그 역할이 결과 보고에 거부된 단계를 적습니다. 묻고 답할 사람이 없는 `claude -p` 실행에서는 거부로 처리됩니다. 의도한 작업이었다면 명령을 직접 실행하거나 파일을 직접 고치면 됩니다.
- `protect-paths`는 Claude의 Write·Edit 도구만 지켜봅니다. `npm install`이 `package-lock.json`을 바꾸는 것처럼 명령이 파일을 바꾸는 경우는 막지 못합니다.
- 레시피에 없는 자동 규칙(예: 변경할 때마다 테스트 실행)은 hook으로 설치할 수 없습니다. 대신 Claude가 플레이북에 단계로 넣을 수는 있습니다. 다만 에이전트가 따르는 지시일 뿐 강제되는 규칙은 아닙니다.

## 보호 설정

프로젝트마다 한 번만 설치하고 모든 하네스가 함께 씁니다. 하네스를 지워도 남습니다.

| 층 | 내용 | 효과 |
|---|---|---|
| 1 | `.claude/settings.json`의 `permissions.deny`: `Read(**/.env)`, `Read(**/.env.*)`, `Read(**/.envrc)`, 그 뒤에 예외 `Read(!**/.env.example)` | Claude의 Read/Edit/Write 도구, 파일 검색(가능한 범위까지), `cat .env` 같은 단순한 Bash 읽기를 거부합니다. 바로 적용됩니다 |
| 2 | `env-guard` hook (모든 Bash 명령 실행 전) | 비밀 환경 변수 파일 이름이 들어 있지만 1층에서 막히지 않은 Bash 명령은 실행 전에 확인을 묻습니다. `node -e` 한 줄 코드나 스크립트가 여기에 해당합니다. `cat .env` 같은 단순 읽기는 묻지 않고 바로 거부됩니다 |
| 3 | 샌드박스 `sandbox.filesystem.denyRead` | 선택 사항이고 harness-kit이 설정하지 않습니다. 모든 명령의 파일 읽기를 막을 수 있지만, 모든 명령의 실행 방식이 바뀌고 Windows 네이티브 환경에서는 쓸 수 없습니다 |

한계: 목적은 비밀 값이 Claude와의 대화에 나오지 않게 하는 것입니다. 프로그램이나 스크립트가 파일을 직접 여는 경우(예: 앱이 dotenv로 `.env`를 읽는 경우)는 막지 않습니다.

`settings.json`에는 추가만 합니다. 빠진 항목만 뒤에 덧붙이고 기존 키, 값, 순서는 그대로 둡니다. 안전하게 합칠 수 없으면 파일을 건드리지 않고 설치를 멈춥니다.

- 파일을 해석할 수 없을 때(주석, BOM, 문법 오류): 고친 뒤 다시 실행하라고 안내합니다.
- JSON으로는 올바르지만 구조가 예상과 다를 때(예: `permissions`가 객체가 아님): 파일을 고친 뒤 다시 실행하라고 안내합니다.
- JSON으로는 올바르지만 일부 값을 바꾸지 않고는 다시 쓸 수 없을 때(아주 큰 정수, `1.0`이나 `1e2` 같은 숫자, 중복 키, 이스케이프된 문자): 메시지 끝에 빠진 항목을 `settings.json` 형식의 JSON으로 보여 줍니다. 예: `{"permissions":{"deny":[...]},"hooks":{"PreToolUse":[...]}}`. 직접 파일에 합친 뒤 다시 실행하면 됩니다.

## Hook: 폴더 신뢰와 끄는 방법

- 프로젝트 에이전트 파일 안의 hook(`output-check`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths`)은 대화형 세션에서 Claude Code의 폴더 신뢰 확인 창을 승인한 뒤에만 실행됩니다. 그 전에는 아무 표시 없이 건너뜁니다. 확인 창이 뜨지 않는 비대화형 실행(`claude -p`, Agent SDK)도 마찬가지입니다.
- `.claude/settings.json`의 hook(`env-guard`)은 다릅니다. Claude Code 문서에 따르면 비대화형 실행에서는 신뢰 확인 없이 프로젝트 설정의 hook을 실행합니다. `.env` 차단 규칙은 신뢰 여부와 상관없이 적용됩니다.
- hook 스크립트를 실행하려면 그 컴퓨터에 Node.js가 있어야 합니다. Node.js가 없으면 hook은 오류만 띄우고 작업은 막지 않으므로 아무것도 검사하지 못합니다. `.env` 차단 규칙은 그대로 적용됩니다.
- 나만 hook을 모두 끄려면 `.claude/settings.local.json`(개인용 파일이라 커밋하지 않습니다)에 `"disableAllHooks": true`를 넣습니다. 공유 파일인 `.claude/settings.json`에 넣으면 모두에게 꺼집니다. 어느 쪽이든 `env-guard` 보호 hook까지 모든 hook이 꺼지고, `.env` 차단 규칙만 남습니다. 역할의 hook 하나만 없애려면 그 에이전트 파일의 `hooks:` 블록에서 해당 항목을 지웁니다. `.claude/hooks/harness-kit/`의 스크립트는 다른 역할이나 하네스가 쓰고 있을 수 있으니 그대로 둡니다. `env-guard`를 없애려면 `settings.json`의 항목을 먼저 지운 뒤 스크립트 파일을 지웁니다.

## 커밋할 파일

harness-kit은 커밋하지 않고 `.gitignore`도 고치지 않습니다.

| 경로 | 커밋 여부 |
|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | 커밋합니다. 팀원이 플러그인 없이 하네스를 쓸 수 있습니다 |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | 커밋합니다. 어떤 파일이 어느 하네스 것인지 기록하며, 처음 요청한 문장도 들어 있습니다 |
| `.claude/harness-kit/drafts/` | 커밋하지 않습니다. 임시 초안입니다 |
| `work/<name>/` | 필요에 따라 정합니다 |

프로젝트 전체에 린트나 포맷 검사(`eslint .`, `prettier --check .`)를 돌린다면 `.claude/`를 그 도구의 제외 목록에 넣으세요. `work/`를 커밋한다면 그것도 넣습니다. 생성된 파일은 프로젝트 스타일이 아니라 Claude Code 형식을 따르기 때문입니다. harness-kit은 이런 도구 설정을 고치지 않습니다.

초안 관련 참고: Claude Code의 기본(default) 권한 모드와 accept-edits 모드에서는 `.claude/` 아래에 초안을 쓸 때 권한 확인 창이 뜹니다. `.claude/`가 보호 폴더이기 때문입니다. 확인 창에서 "Yes, and allow Claude to edit files in this project's .claude folder for this session"을 고르면 초안을 고칠 때마다 다시 묻지 않습니다.

새 실행 명령이 `/` 메뉴에 보이지 않으면 `/reload-skills`를 실행하세요.

## 플러그인 폴더 구성

| 폴더 | 무엇인가 | 언제 쓰이나 | 사용자 프로젝트에 복사되나 |
|---|---|---|---|
| `references/` | Claude가 읽는 안내 문서입니다. 역할 설계(`role-design`), 코드 분석(`codebase-analysis`), 템플릿 활용(`templates`), hook 고르기(`hook-selection`), 설계도 작성(`blueprint-schema`), 에이전트·스킬 작성(`writing-agents`, `writing-skills`), 설치 후 안내(`usage-guide`)를 다룹니다 | `/harness-kit:new`가 단계마다 필요한 문서를 읽습니다. 설계 단계에서 읽고, 사용 안내(`usage-guide`)는 설치 뒤에 읽습니다 | 아니요 |
| `agents/` | 읽기 전용 분석 에이전트 `codebase-analyst`입니다. `kit.mjs scan`이 만든 목록에 있는 파일만 읽고 도구는 Read와 Glob만 씁니다. 찾은 코드 컨벤션은 근거 파일과 함께 돌려줍니다 | 코드 프로젝트에서 `/harness-kit:new`가 설계 전에 실행합니다 | 아니요. 분석 결과는 미리보기에서 승인한 코드 컨벤션 스킬로만 프로젝트에 들어갑니다 |
| `templates/` | 자주 쓰는 팀을 미리 만들어 둔 설계도입니다. 역할, 플레이북, 작업 흐름, hook이 이미 작성돼 있고 검증도 마쳤습니다. 지금은 `code-review`(`/change-review` 팀) 하나입니다 | 목표에 맞는 템플릿이 있으면 `/harness-kit:new`가 거기서 시작해 프로젝트와 언어에 맞게 고칩니다 | 아니요. 템플릿으로 만든 하네스도 다른 하네스처럼 미리보기를 거쳐 설치됩니다 |
| `recipes/` | 검증된 hook 틀입니다. 레시피마다 실행 시점, hook 종류, 받을 수 있는 값이 정해져 있습니다. 모두 여섯 가지이며 위 "Hook 레시피"에 정리돼 있습니다 | 설계도에는 레시피 이름과 값만 적고, 실제 hook은 스크립트가 레시피로 만듭니다. 그래서 Claude가 hook 명령을 마음대로 쓰지 못합니다 | 일부만 복사됩니다. 사용하는 레시피의 스크립트는 `.claude/hooks/harness-kit/`에 한 번만 복사되고 hook 항목은 에이전트 파일에 들어갑니다(`env-guard`는 `settings.json`). `output-check`는 스크립트 없이 에이전트 파일 안의 hook 항목이 됩니다 |
| `scripts/` | 매번 똑같이 동작해야 하는 Node.js 부분입니다. `kit.mjs`에 명령 5개(`status`, `scan`, `plan`, `apply`, `validate`)가 있고, `lib/`에 도구 감지와 분석용 파일 목록, 검증, 파일 생성, 미리보기와 승인 코드, `settings.json` 병합, 롤백 포함 설치가 들어 있습니다 | `/harness-kit:new`가 Bash로 `kit.mjs`를 실행합니다. 상태 확인에서 `status`, 코드 분석에서 `scan`, 미리보기에서 `plan`, 설치에서 `apply`를 쓰고, 그다음 `validate`를 한 번 실행합니다. `apply`는 쓴 파일을 검증하고 오류가 있으면 되돌립니다. `/harness-kit:check`는 `validate`만 실행합니다 | 아니요 |

정리하면 `references/`는 Claude의 판단을 안내하고 `templates/`는 검증된 출발점이 됩니다. `agents/`의 분석 에이전트는 읽기만 하고, `recipes/`는 hook이 될 수 있는 범위를 제한하며, `scripts/`는 모든 파일 쓰기와 검사를 맡습니다. 그래서 안전 규칙이 Claude가 지시를 잘 따르는지에 달려 있지 않습니다.

## 개발

```bash
npm test
```

테스트는 의존성 없이 `node:test`로 돌아갑니다. 단, 테스트 스크립트의 `--test-concurrency` 옵션은 Node.js 20.10 이상이 필요합니다. 플러그인 매니페스트는 다음 명령으로 검증합니다.

```bash
claude plugin validate . --strict
```

폴더 구조:

```text
.claude-plugin/      plugin.json, marketplace.json
skills/new/          /harness-kit:new 스킬
skills/check/        /harness-kit:check 스킬
agents/              읽기 전용 codebase-analyst 에이전트
references/          스킬이 읽는 안내 문서 (역할 설계, 코드 분석, 템플릿, 설계도 스키마, 에이전트·스킬 작성법, hook, 사용 안내)
templates/           미리 만들어 둔 설계도 (code-review)
recipes/             검증된 hook 레시피 (env-guard, output-check, bash-confirm, auto-format, lint-feedback, protect-paths)
scripts/kit.mjs      명령줄 스크립트: status | scan | plan | apply | validate
scripts/lib/         도구 감지와 scan, 검증, 파일 생성, 계획, `settings.json` 병합, 롤백 포함 설치
tests/               node:test 테스트와 픽스처
```

## 라이선스

아직 정하지 않았습니다.
