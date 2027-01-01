<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="">

<h1>나만의 파일 탐색기</h1>

한글 문서는 열지 않고 보고, 초성만 쳐도 찾고,<br>
어질러진 폴더는 한 번에 정리하는 파일 탐색기

<a href="https://github.com/eunchaipark/my-file-explorer/releases/latest/download/my-file-explorer-setup.exe"><img src="docs/images/download.svg" height="48" alt="Windows 11용 설치 파일 받기"></a>

[사용법](docs/사용법.md) · [바뀐 점](CHANGELOG.md) · [개발](docs/개발.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/main-dark.webp">
  <img src="docs/images/main-light.webp" alt="폴더에서 PPT 파일을 고르자 오른쪽에 첫 장과 정보가 나온 모습">
</picture>

</div>

## 열지 않고 미리 봅니다

파일을 고르고 <kbd>Space</kbd>를 누르면 한글, 워드, 엑셀, PPT, PDF가 그 자리에서 보입니다. 한글이나 오피스가 없는 컴퓨터에서도 보이고, <kbd>→</kbd>를 누르면 다음 파일로 넘어갑니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/preview-dark.webp">
  <img src="docs/images/preview-light.webp" alt="스페이스바로 한글 문서를 열고, 화살표로 엑셀, PDF, PPT를 차례로 넘겨 보는 모습">
</picture>

## 초성만 쳐도 찾습니다

`ㄱㅈㅅ`만 쳐도 견적서가 모두 나옵니다. 종류, 크기, 날짜로 좁히고, 문서 안에 적힌 글자로도 찾습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.webp">
  <img src="docs/images/search-light.webp" alt="찾기 칸에 ㄱㅈㅅ을 치자 여러 폴더에 있던 견적서 다섯 개가 나온 모습">
</picture>

## 어질러진 폴더를 정리합니다

‘최종’과 ‘진짜최종’이 뒤섞인 폴더에서 어떤 파일을 어디에 넣고 이름을 어떻게 맞출지 먼저 보여 줍니다. 마음에 들면 누르고, 마음이 바뀌면 <kbd>Ctrl</kbd>+<kbd>Z</kbd> 한 번으로 되돌립니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tidy-dark.webp">
  <img src="docs/images/tidy-light.webp" alt="왼쪽에는 지금 파일 이름이, 오른쪽에는 정리한 뒤의 폴더와 새 이름이 나란히 나온 모습">
</picture>

## 이것도 됩니다

- **나란히 보기**: 폴더 두 개를 한 창에 놓고 파일을 옮깁니다.
- **서버 연결**: NAS의 공유 폴더와 SFTP, FTP, WebDAV 서버를 내 폴더처럼 엽니다.
- **압축**: zip, 7z, rar, alz, egg를 풀고, 풀지 않고도 안을 들여다봅니다.
- **사진과 PDF**: 아이폰 사진을 JPG로 바꾸고, 사진과 PDF를 한 파일로 묶습니다.
- **디스크 정리**: 지워도 되는 파일을 찾아 크기와 까닭을 보여 줍니다.
- **이름으로 가기**: <kbd>Ctrl</kbd>+<kbd>K</kbd>를 누르고 몇 글자만 치면 그 폴더로 갑니다.

기능마다 쓰는 법과 단축키는 [사용법](docs/사용법.md)에 있습니다.

## 설치

1. [설치 파일](https://github.com/eunchaipark/my-file-explorer/releases/latest/download/my-file-explorer-setup.exe)을 받아 실행합니다.
2. ‘PC를 보호했습니다’가 나오면 **추가 정보**와 **실행**을 차례로 누릅니다. 유료 인증서가 없는 개인용 앱이라 나옵니다.
3. 새 버전이 나오면 왼쪽 아래에 **업데이트** 버튼이 생깁니다. 한 번 누르면 끝납니다.

## 파일을 밖으로 보내지 않습니다

미리 보고, 찾고, 정리하는 일은 모두 이 컴퓨터 안에서 합니다. 직접 연결한 서버를 빼면 앱이 접속하는 곳은 새 버전을 확인하는 이 저장소뿐이고, 그것도 설정에서 끌 수 있습니다.
