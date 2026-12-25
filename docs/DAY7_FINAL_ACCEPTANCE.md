# 검증 결과 - HobbyStamp Day 7 Frontend CI/CD

검증 기준일: 2026-12-25
작성 단계: 7-16-9 (최종 문서 및 Git 변경 검토)
상태: Frontend CI/CD 구현 및 기록된 운영 검증 완료. Day 7 전체 최종 종료 판정은 후속 단계에서 수행한다.

## 1. 운영 기준 및 재현 가능한 근거

| 항목 | 검증 기록 |
| --- | --- |
| 운영 배포 소스 Commit | 408bdc21d3880648a7baf299deb2abbcba0352df |
| 운영 Release | 408bdc21d388-51727601910-1 |
| 빌드 시각 (UTC) | 2026-12-25T04:53:23.668Z |
| 최종 정상 배포 Artifact | 17824604921 |
| GitHub Artifact 크기 | 122,948 bytes |
| Artifact 만료 예정 (UTC) | 2027-01-24T04:53:23Z |
| CI/CD Workflow | .github/workflows/frontend-cicd.yml |
| Rollback Workflow | .github/workflows/frontend-rollback.yml |

- CI/CD Workflow Git blob: `415cc42909f16e1c34692aaa3dde6f7c92ffbbcd` (4,439줄).
- Rollback Workflow Git blob: `396ca68a1c31f20c1d1572fc2ea1a1139a4c7e26` (3,966줄).
- 두 원문 파일의 Git blob 해시를 기존 검증 기록과 직접 대조하였다.
- 최종 Artifact의 Digest는 GitHub 메타데이터에서 확인했다. 해당 ZIP의 직접 다운로드·SHA-256 재계산까지 검증한 것은 아니다.
- 운영 확인: https://d3l27qr8ennyzt.cloudfront.net/version.json
- 문서만 변경하는 Commit으로 원격 main이 갱신되더라도 Frontend 배포 조건을 충족하지 않으면 기존 운영 Release를 유지하는 것이 정상이다.

## 2. CI/CD 구현 범위

- React/TypeScript/Vite 기반 Frontend의 GitHub Actions CI 및 운영 CD 분리.
- main/develop의 PR 및 push, 수동 dispatch 지원. 변경 경로에 따라 CI와 CD 필요 여부를 구분한다.
- Node.js 24.11.0 고정, npm 버전 출력, npm Cache, `npm ci --include=dev`, `npm run test:typecheck`, ESLint 경고 0개 기준, `npm test`, `npm audit --include=dev --audit-level=high`, Production Build.
- Production API 경로 `/api` 검증, 민감정보 패턴 검사, 빌드 파일 구조 검증, Release Metadata 및 SHA-256 Manifest 생성.
- CI가 성공하고 main의 배포 조건을 충족해야 정상 CD가 실행된다. PR CI에서 검증 Artifact를 생성할 수 있지만 운영 CD는 실행하지 않는다. PR 빌드 SHA는 Synthetic Merge Commit SHA일 수 있다.
- 필수 CI 상태 검사 및 브랜치 보호를 적용한 것으로 기존 검증 기록에 확인되었다. 독립 리뷰어 승인은 강제하지 않는다.
- CI Artifact를 CD에서 재사용한다. 정상 CD는 Artifact ID·내부 Metadata·Manifest를 확인하며, 직접 ZIP SHA-256 재계산은 롤백 Workflow에서 별도로 수행한다.
- Playwright 탐색은 로컬 검증에서 수행했다. 현재 Workflow에 E2E 탐색 또는 실제 전체 E2E 실행 Step은 없다.

## 3. 배포 보안 및 일관성

- Production Environment 및 GitHub OIDC 기반 임시 AWS 자격 증명 사용. 장기 AWS Access Key를 GitHub Actions Secrets에 저장하지 않는 구조이다.
- OIDC 요청 세션 1,800초, 승인된 Action Commit SHA 고정, 운영 계정 및 대상 검증. 기존 조사에서 배포 Role에 2개 Customer Managed Policy, 0개 Inline Policy를 확인했다.
- S3 지정 Bucket 및 객체 범위의 조회·업로드, CloudFront 지정 Distribution 조회·Invalidation 권한만 부여하는 정책으로 구성했다. 객체 삭제·인프라 변경 권한은 부여하지 않았다.
- 정상 CD는 AWS 인증 이전 및 최종 배포 사전검증에서 최신 main을 확인한다. 롤백은 실행 Workflow의 최신 main과 과거 대상 Release의 출처를 구분한다.
- 정상 CD와 롤백은 Job 수준의 동일 Concurrency Group을 사용하며 `cancel-in-progress: false`로 설정한다. 실제 Queue 경합 또는 FIFO 순서 보장은 검증하지 않았다.
- 해시 에셋, 비해시 정적 파일 및 version.json, index.html 순서로 배포한다. 개별 객체 조건부 요청을 사용하고 이전 해시 에셋을 삭제하지 않는다.
- 해시 에셋 365일 immutable, HTML/version.json 재검증, SVG 1시간 Cache-Control. CloudFront 기본 관리형 Cache Policy의 최소 TTL 1초 제약을 고려한다.
- 6개 경로(`/`, `/index.html`, `/mypage`, `/favicon.svg`, `/icons.svg`, `/version.json`)만 무효화한다. 해시 에셋, API 및 와일드카드 경로 제외.
- Invalidation 완료 후 정적 HTTP 응답, Content-Type, Cache-Control, 파일 크기·SHA-256 및 Release를 확인한다. 비인증 API 401은 별도 운영 검증에서 확인하였다.

## 4. 실제 실행 성과

| 유형 | Run ID | CI | CD | 전체 Workflow |
| --- | --- | ---: | ---: | ---: |
| 자동 배포 | 51308690608 | 33초 | 89초 | 135초 |
| 수동 배포 | 51310002353 | 42초 | 68초 | 128초 |
| 임시 Probe 원복 자동 배포 | 51727601910 | 30초 | 88초 | 131초 |
| 선정 3건 평균 | - | 35.00초 | 81.67초 | 131.33초 |

- 통제된 CI 실패 Run 51311986559: 전체 383개 테스트 중 382개 성공, 의도적 실패 1개. CI 실패, CD Skipped, CD 실행 Step 0, Artifact 0. PR #42는 미병합 종료하고 임시 브랜치를 정리했다.
- 위 실패 사례는 PR 이벤트 자체도 CD 제외 조건이다. 실제 실패 Run에서 CD 미실행을 확인했으며 CI 성공 Gate는 소스에서 대조했다. 실패한 main push를 실제 운영에서 발생시키지는 않았다.
- PR #43으로 롤백 Workflow를 도입했을 때 기존 Release 유지 및 CD Skipped 확인.
- PR #44의 검증용 Artifact를 Synthetic Merge SHA와 대조했다. 최종 main 병합 후 CI 20/20, CD 18/18 Step 성공, 자동 검증 70/70, SPA 경로 8/8, 정적 파일 4/4, 보호 API 401을 기록했다.
- 대표 3건의 평균은 전체 Workflow 이력 성공률이 아니다. 기존 수동 방식 대비 절감률은 측정하지 않았다.

## 5. 실제 운영 롤백 및 복귀

수동 롤백은 승인 입력, 이전 성공 CD Artifact 출처·Run Attempt·Archive Digest·안전한 ZIP 경로·내부 Manifest를 확인한다. OIDC 인증 및 최종 사전검증에서 S3의 현재 Release와 공개 version.json 일치 여부를 확인한 뒤 업로드한다.

| 항목 | 이전 정상 버전 롤백 | 최신 정상 버전 복귀 |
| --- | --- | --- |
| 실행 Run | 51510926495 | 51699200429 |
| 대상 Release | aa31cde7f72e-51253180785-2 | 6bd42710bfa9-51310002353-1 |
| 대상 Artifact | 17629828303 | 17651044461 |
| Workflow 결과 | Success | Success |
| Workflow 실행 시간 | 109초 | 105초 |
| Job 실행 시간 | 87초 | 94초 |
| Dispatch 후 기록된 완료 관측 | 117.74초 | 107.06초 |
| 내부 Manifest | 7/7 | 7/7 |
| CDN 파일 SHA-256 및 크기 | 6/6 | 6/6 |
| 배포 파일 합계 | 411,432 bytes | 411,471 bytes |
| 운영 HTML 경로 | 9/9 | 9/9 |
| 브라우저 수동 기능 확인 | 10/10 | 11/11 |

- 두 실행의 기록된 관측 시간은 각 300초 목표 이내이며 자동 재시도는 0회였다. 롤백은 Workflow 완료 관측 시간이며 운영 Release 일치는 별도 검증했다. 복귀는 복구 완료 관측 시간이다. 두 관측 기준의 완전한 동일성이나 실제 장애 MTTR/SLA를 주장하지 않는다.
- 이전 Release의 S3 파일은 SHA-256·크기 각 6/6, Invalidation은 Completed 및 지정 경로 6/6으로 검증하였다.
- 복귀 검증 후 임시 UI 제목과 관련 테스트 3개 파일을 원복하여 최종 운영 Release를 배포했다.

## 6. 보존 및 운영 정책

- 선정 정상 배포 Artifact 3/3이 조사 당시 만료되지 않았고 30일 보존 정책을 확인했다. 이전 Release 로컬 ZIP 2/2의 SHA-256을 확인했으나 자동화된 원격 재해 복구는 아니다.
- S3 객체 10개(1,510,975 bytes), 해시 에셋 6개 중 현재 참조 2개 및 이전 후보 4개. 6개 모두 90일 미만이었다. 자동 Lifecycle 없음, Versioning 미사용. 최소 90일 보존 후 참조·복구 필요성을 검토하는 정책이며 자동 삭제는 하지 않는다.
- 조건부 AWS 정리 검증 149개 성공, 정리 후보 0개, 실제 리소스 삭제·수정 0건. 조회 범위에 한정한다.
- 선정 Workflow 로그 11개(정상 8개, 실패 3개), 12개 민감 패턴 범주를 스캔하여 후보 0건을 기록했다. 전체 과거 로그 및 Git 이력을 대상으로 한 보안 감사는 아니다.
- 사용량 및 예산 상태를 조사했다. 비용 예측, 크레딧 적용 후 순청구 표시와 실제 확정 청구액을 구분하고, 비용 절감률 또는 영구 무과금 운영을 주장하지 않는다.

## 7. 검증 한계와 인수인계

- S3 다중 객체 배포는 비원자적이다. 부분 배포는 로컬 모형 10/10 및 운영 읽기 검사로 검증했으며 실제 운영 부분 장애를 강제 주입하지 않았다.
- 전체 Edge, 모든 브라우저, 전체 CRUD 및 전체 E2E·AI 회귀, 동시 대규모 부하, 장기 가용성은 검증하지 않았다.
- 최신성 검사 이후의 경쟁 조건, 외부 AWS 작업, Artifact 만료 및 장기 보존 위험이 남아 있다.
- 이전 Frontend와 현재 Backend API의 호환성을 확인해야 한다. Frontend 롤백은 Backend/DB를 자동 복구하지 않는다.
- Backend CI/CD는 Day 8 범위이다. 기존 Frontend Workflow, 인증 설정, 운영 Release를 보존한다. 발견된 API 타입 계약 관련 기술 부채는 별도 내부 문서로 관리한다.
- 이 문서는 제공된 실행 기록, 로컬/원격 Git 및 운영 Release 인벤토리, 보관된 Workflow 소스 원문의 대조 결과를 요약한 것이다. 과거의 모든 로그·AWS 설정·비용 원본을 새로 조회한 것은 아니며 최종 원격·AWS·서비스 재검증과 Day 7 종료 판정은 후속 단계에 남아 있다.

## 8. 실행 근거 링크

- 최초 배포 및 OIDC 복구: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51253180785
- 자동 배포: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51308690608
- 수동 배포: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51310002353
- 통제된 실패: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51311986559
- 롤백 Workflow 도입: https://github.com/YeJin-Kim-code/Hobby_madness_train/pull/43
- 롤백 훈련: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51510926495
- 복귀 훈련: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51699200429
- Probe 원복: https://github.com/YeJin-Kim-code/Hobby_madness_train/pull/44
- 최종 정상 배포: https://github.com/YeJin-Kim-code/Hobby_madness_train/actions/runs/51727601910
