# Insight Comment Collector

GitHub Pages에서 실행되는 **YouTube 공개 댓글 수집기**. Python이나 별도 서버가 필요하지 않습니다.

## 사용하기
1. Repository **Settings → Pages → Build and deployment → Deploy from a branch** 에서 `main` / `/(root)` 설정
2. 배포 주소: https://kimsnake.github.io/InsightCommentCollector/
3. [Google Cloud Console](https://console.cloud.google.com/apis/library/youtube.googleapis.com)에서 YouTube Data API v3 활성화
4. [Credentials](https://console.cloud.google.com/apis/credentials)에서 API 키 발급. API 제한: **YouTube Data API v3**. 웹사이트 제한: HTTP referrers `https://kimsnake.github.io/InsightCommentCollector/*` (프로젝트 설정에 따라 허용 패턴 조정)
5. 페이지에서 API 키와 영상 URL을 입력하고 수집 시작 → CSV 다운로드.

**경고:** 브라우저 API 키는 개발자 도구의 네트워크 요청에서 확인할 수 있습니다. GitHub 저장소에 입력하거나 공유하지 말고 반드시 API/웹사이트 제한을 설정하세요. 이 프로그램 자체는 키를 저장하지 않습니다.

## 수집 형식
`Comment, Author, Type, Published, Likes, Reply Count, Comment ID, Parent ID` (TunePocket 호환 열 순서).
일반 댓글과 답글을 각 API 페이지에서 가져오며 ID 기준 중복 제거, CSV UTF-8 BOM, Excel 수식 주입 완화 적용.

## 제한
- YouTube Data API v3에서 조회 가능한 공개 댓글만 가져옵니다. 삭제/비공개/접근 제한 댓글 불가.
- `commentThreads.list`는 모든 답글을 주지 않을 수 있으므로 `comments.list(parentId=...)`로 전체 답글 페이지를 따로 조회합니다.
- 동적 API이므로 전체 댓글 수가 고정되지 않고, 진행 막대는 *활동 표시*이지 총량 대비 백분율이 아닙니다.
- 요청 중 오류가 나거나 중단하면 그 시점까지 가져온 CSV를 다운로드할 수 있습니다.
- 수집한 원본 데이터의 저장·보관·재배포는 [YouTube API 정책](https://developers.google.com/youtube/terms/developer-policies)을 따르세요.
- 현재 실물 API 키로 라이브 호출 및 배포 도메인 CORS 동작을 검증하지 않았습니다.

## 개발
정적 HTML/CSS/JavaScript. 의존성 없음. YouTube API 공식 문서: [commentThreads.list](https://developers.google.com/youtube/v3/docs/commentThreads/list) / [comments.list](https://developers.google.com/youtube/v3/docs/comments/list).

## v1.1 영상 및 채널 정보
videos.list, channels.list, videoCategories.list로 공개 메타데이터를 조회합니다. 영상정보 MD, 메타데이터 JSON, 기존 댓글 CSV를 각각 다운로드합니다. JSON은 API가 반환한 영상·채널·카테고리 리소스와 수집 상태를 보존합니다. 자막 원문과 영상 파일은 수집하지 않습니다. 일부 필드는 미공개이거나 누락될 수 있습니다. 댓글 CSV는 기존 열 순서를 유지하고 최상위 댓글의 Reply Count를 수정했습니다. 실제 API 및 브라우저 실행은 아직 검증하지 않았습니다.
