# 🚂 광기의 취미열차 (HobbyStamp)

> 취미를 기록하고, 성취를 모으고, AI를 통해 자신의 활동을 돌아보는 취미 관리 플랫폼

## 1. 프로젝트 소개

광기의 취미열차는 사용자가 다양한 취미 활동을 기록하고, 스탬프를 통해 성취 경험을 시각화하며, 커뮤니티와 AI 기반 활동 분석을 통해 지속적인 취미 생활을 지원하는 서비스입니다.

서비스 기획부터 데이터베이스 설계, REST API 개발, 프론트엔드 구현, AWS 클라우드 배포 및 운영 환경 구축까지 수행한 개인 풀스택 프로젝트입니다.

- 개발 형태: 개인 프로젝트
- 담당 범위: 기획, 설계, Frontend, Backend, Database, Infrastructure
- 서비스 URL: https://d3l27qr8ennyzt.cloudfront.net

## 2. 주요 기능

### 🔐 인증 및 사용자 관리

- 회원가입 및 로그인
- JWT 기반 사용자 인증
- bcrypt 기반 비밀번호 해싱
- 인증 미들웨어를 통한 접근 제어
- 리소스 소유권 검증을 통한 인가 처리

### 🎨 취미 관리

- 취미 목록 조회
- 사용자별 취미 등록
- 등록한 취미 관리

### 📝 취미 활동 기록

- 취미 활동 기록 작성 및 조회
- 기록 수정 및 삭제 API
- 취미별 활동 기록 조회
- 목표 달성 여부 관리

### 🏅 스탬프

- 활동 기록 및 목표 달성에 따른 스탬프 발급
- 취미별 스탬프 조회
- 사용자 성취 경험 시각화

### 💬 커뮤니티

- 게시글 작성, 조회, 수정 및 삭제
- 댓글 작성, 조회, 수정 및 삭제
- 게시글 및 댓글 작성자 권한 검증

### 📊 대시보드 및 마이페이지

- 사용자별 취미 활동 현황 조회
- 활동 기록 및 스탬프 정보 조회
- 개인 활동 데이터 관리

### 🤖 AI

- Groq LLM API 연동
- 사용자 취미 활동 요약
- 활동 데이터 기반 AI 분석

### AI 취미 성향 분석

- Deep Digger: 한 가지 취미를 깊게 탐구하는 유형
- Explorer: 다양한 취미와 새로운 경험을 즐기는 유형
- Connector: 취미를 통해 사람들과 교류하는 유형
- Achiever: 목표와 성취를 중요하게 생각하는 유형
- Healing: 취미를 통해 휴식과 회복을 추구하는 유형

### AI와 정량 데이터의 역할 분리

- 정량 데이터는 서버와 데이터베이스에서 계산합니다.
- 취미 성향과 자연어 요약은 AI 모델의 역할로 분리합니다.
- AI가 정량 데이터를 임의로 생성하는 위험을 줄이는 것을 설계 목표로 합니다.


## 3. 기술 스택

| 구분 | 기술 |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, Axios, React Router |
| Backend | Node.js, Express, TypeScript |
| Database | MySQL, TypeORM |
| Authentication | JWT, bcrypt |
| AI | Groq API |
| Cloud | AWS EC2, RDS, S3, CloudFront |
| Web Server | Nginx |
| Process Manager | PM2 |
| OS | Amazon Linux 2023 |
| DNS / HTTPS | DuckDNS, Let's Encrypt, Certbot |
| Version Control | Git, GitHub |

## 4. 시스템 아키텍처

```mermaid
flowchart TD
    U[User Browser] -->|HTTPS| CF[AWS CloudFront]
    CF -->|Static Files / OAC| S3[Amazon S3]
    CF -->|API Requests / HTTPS| NG

    subgraph EC2[Amazon EC2]
        NG[Nginx Reverse Proxy]
        NG -->|Port 3000| BE[Node.js / Express]
        PM[PM2] -. Process Management .-> BE
    end

    BE --> ORM[TypeORM]
    ORM -->|MySQL / Port 3306| DB[(Amazon RDS)]
    BE --> AI[Groq LLM API]
```

### 아키텍처 설계

- S3와 CloudFront를 활용한 정적 프론트엔드 배포
- CloudFront 경로 기반 요청 분기를 통한 프론트엔드와 API 통합
- Nginx 리버스 프록시를 통한 백엔드 요청 전달
- EC2와 RDS를 분리하여 애플리케이션 및 데이터베이스 운영
- PM2를 활용한 백엔드 프로세스 관리
- CloudFront Functions를 활용한 SPA 라우팅 처리
- HTTPS 기반 사용자 및 Origin 통신

### API 요청 처리 흐름

React UI -> API Layer -> Axios -> Express Router

-> Authentication Middleware -> Controller -> Service

-> TypeORM / MySQL 또는 Groq API

인증이 필요한 API의 개념적 처리 구조입니다.
실제 Endpoint와 인증 정책은 최신 API 명세를 기준으로 확인합니다.

## 5. 데이터베이스 구조

| 테이블 | 역할 |
|---|---|
| users | 사용자 계정 |
| hobbies | 기본 취미 정보 |
| user_hobbies | 사용자별 등록 취미 |
| hobby_records | 취미 활동 기록 |
| stamps | 활동 및 목표 달성 스탬프 |
| posts | 커뮤니티 게시글 |
| comments | 게시글 댓글 |

TypeORM을 활용하여 엔티티 간 관계를 정의하고 사용자, 취미, 활동 기록, 스탬프 및 커뮤니티 데이터를 관리합니다.

## 6. 보안 설계

### 애플리케이션 보안

- bcrypt 기반 비밀번호 해싱
- JWT 기반 인증
- 인증 미들웨어를 활용한 보호 API 접근 제한
- 게시글, 댓글 및 활동 기록의 소유권 검증
- 게시글 및 댓글 API 응답의 민감정보 제거
- 환경변수를 활용한 인증 정보 및 API Key 관리

### 인프라 보안

- S3 Public Access 차단
- CloudFront OAC 기반 S3 접근 제어
- Security Group 기반 네트워크 접근 제한
- CloudFront Origin 인증을 통한 백엔드 직접 접근 제한
- RDS Public Access 비활성화
- RDS 스토리지 암호화
- HTTPS 인증서 자동 갱신
- Linux 민감정보 파일 접근 권한 제한

## 7. 주요 트러블슈팅

### 7-1. 프론트엔드와 백엔드 API 연결 오류

**문제**

배포 환경에서 API Base URL 및 중복 경로 설정으로 인해 정상적인 API 요청이 이루어지지 않는 문제가 발생했습니다.

**해결**

- 개발 환경과 운영 환경의 API 주소 분리
- Axios Base URL 및 API 경로 정리
- CloudFront와 Nginx의 요청 전달 경로 통일

**결과**

운영 환경에서 동일 Origin 기반 API 통신을 구성했습니다.

### 7-2. SPA 새로고침 시 403 오류

**문제**

React Router 기반 페이지에서 새로고침하거나 URL로 직접 접근할 경우 S3에 해당 경로의 객체가 존재하지 않아 접근 오류가 발생했습니다.

**해결**

- CloudFront Functions를 활용한 URI Rewrite 구현
- 프론트엔드 라우팅 요청을 index.html로 전달
- API 및 정적 리소스 요청은 Rewrite 대상에서 제외

**결과**

SPA 라우팅을 정상적으로 지원하면서 API 오류 응답이 프론트엔드 페이지로 변환되는 문제를 방지했습니다.

### 7-3. API 응답 민감정보 노출

**문제**

TypeORM 관계 조회 결과를 그대로 반환하는 과정에서 게시글 및 댓글 응답에 사용자 민감정보가 포함되는 문제를 발견했습니다.

**해결**

- API 응답 데이터 구조 개선
- 사용자 정보 중 필요한 필드만 반환하도록 수정
- 배포 환경의 API 응답 재검증

**결과**

게시글 및 댓글 조회 API에서 불필요한 사용자 민감정보가 반환되지 않도록 개선했습니다.

### 7-4. 백엔드 Origin 직접 접근 제한

**문제**

CloudFront를 우회하여 백엔드 서버에 직접 접근할 수 있는 보안 위험을 확인했습니다.

**해결**

- Security Group을 활용한 HTTPS 접근 범위 제한
- CloudFront Origin Custom Header 설정
- Nginx에서 Origin 인증 헤더 검증
- 백엔드 애플리케이션 포트의 외부 접근 차단

**결과**

정상적인 API 요청은 CloudFront를 경유하도록 구성하고 직접 접근 경로를 제한했습니다.

### 7-5. 테스트 데이터 정리 및 데이터 무결성

**문제**

배포 테스트 과정에서 생성된 사용자 및 관련 데이터의 안전한 정리가 필요했습니다.

**해결**

- 사용자별 관련 데이터 조회
- RDS 자동 백업 및 복원 가능 시간 확인
- 외래키 관계를 고려한 삭제 순서 적용
- MySQL Transaction 기반 삭제 처리
- 예상 삭제 개수 불일치 시 Rollback 처리

**결과**

테스트 데이터 12개 행을 삭제하고 기본 취미 데이터와 서비스의 정상 동작을 확인했습니다.

## 8. 배포 및 운영 환경

| 서비스 | 구성 |
|---|---|
| EC2 | t3.micro |
| EBS | gp3, 8GiB |
| RDS | MySQL, db.t4g.micro, Single-AZ |
| RDS Storage | gp3, 20GiB |
| S3 | Private Bucket |
| CloudFront | Free Plan |
| RDS Backup | 자동 백업, 7일 보존 |
| Region | ap-northeast-2 (Seoul) |

### 운영 관리

- PM2 프로세스 상태 및 로그 확인
- Nginx Access Log 및 Error Log 점검
- HTTPS 인증서 자동 갱신 구성
- RDS 자동 백업 및 복구 가능 상태 확인
- AWS Billing 및 Cost Explorer 기반 비용 분석
- AWS Budgets 기반 월별 비용 알림 설정
- 미사용 클라우드 리소스 점검

## 9. 비용 최적화

현재 인프라 규모에 적합한 소형 인스턴스와 CloudFront 무료 요금제를 사용하고 있습니다.

| 항목 | 30일 상시 운영 예상 비용 |
|---|---:|
| EC2 | $9.36 |
| EBS | $0.73 |
| Public IPv4 | $3.60 |
| RDS Instance | $18.00 |
| RDS Storage | $2.62 |
| 합계 | $34.31 |

- 2026년 12월 기준 사용 단가로 산정
- 크레딧, 세금 및 추가 트래픽 비용 제외
- AWS Budgets를 활용한 월 $40 비용 알림 설정

## 10. 향후 개선 계획

### DevOps 및 인프라

- [ ] GitHub Actions 기반 Frontend CI/CD
- [ ] GitHub Actions 기반 Backend CI/CD
- [ ] Application Load Balancer 구축
- [ ] Auto Scaling 구성
- [ ] CloudWatch 모니터링 강화
- [ ] 부하 테스트 및 성능 분석

### 백엔드 및 보안

- [ ] Refresh Token 도입
- [ ] API 입력값 검증 강화
- [ ] 예외 처리 및 오류 응답 표준화
- [ ] TypeORM Migration 기반 스키마 관리
- [ ] 스탬프 중복 생성 방지
- [ ] 데이터 생성 과정의 트랜잭션 적용
- [ ] 데이터베이스 쿼리 최적화
- [ ] 단위 테스트 및 통합 테스트 구축

### 서비스 기능

- [ ] 취미 기록 수정 UI
- [ ] 취미별 세부 기능 및 업적 시스템
- [ ] GPS 및 지도 API 연동
- [ ] 위치 기반 취미 추천
- [ ] 실시간 기능
- [ ] AI 기반 개인화 기능 확장
- [ ] 게시글 및 댓글 요약 기능 확장

## 11. 프로젝트 목표

단순한 CRUD 기능 구현을 넘어 실제 서비스 배포와 운영 과정에서 발생하는 문제를 경험하고, 애플리케이션 개발부터 클라우드 인프라, 보안, 데이터 무결성 및 비용 관리까지 고려하는 개발 역량을 기르는 것을 목표로 합니다.


<!-- DAY6-VERIFICATION-START -->

## V4.1 Stabilization and Automated Testing

- [Stabilization results and open risks](day6-stabilization.md)
- [API route inventory](api-route-inventory.md)
- [Automated test execution guide](test-execution.md)

<!-- DAY6-VERIFICATION-END -->
