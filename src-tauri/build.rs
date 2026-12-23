fn main() {
    // 버전이 적힌 곳. 버전만 바꿔도 새 버전으로 빌드한다.
    println!("cargo:rerun-if-changed=../package.json");
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("빌드 설정을 읽지 못했습니다");
}
