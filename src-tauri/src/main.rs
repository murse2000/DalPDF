#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod engine;
mod acceleration;
mod translation;
mod updater;
mod model_store;
mod default_app;
mod assistant_export;
mod printing;
#[cfg(target_os="macos")]
mod printing_macos;
#[cfg(target_os="windows")]
mod printing_windows;
use std::sync::{mpsc, Mutex};
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::Manager;
type Reply = std::result::Result<serde_json::Value, engine::ApiError>;
enum Job {
    Pdf(engine::Request,mpsc::Sender<Reply>), Export(assistant_export::Request,mpsc::Sender<Reply>),
    #[cfg(target_os="windows")]
    PrintInfo(std::path::PathBuf,mpsc::Sender<Reply>),
    #[cfg(target_os="windows")]
    Print(std::path::PathBuf,printing_windows::Settings,mpsc::Sender<Reply>),
    #[cfg(target_os="macos")]
    PrintPassword(mpsc::Sender<Reply>),
}
struct Worker(mpsc::Sender<Job>);
struct PendingFiles(Mutex<Vec<String>>);

// Some Windows launchers pass absolute paths without quoting their spaces.
// Finish each path at its PDF extension before collecting the next one.
fn startup_pdfs(args: impl Iterator<Item=String>) -> Vec<String> {
    let mut files = Vec::new();
    let mut parts = Vec::new();
    for arg in args {
        if std::path::Path::new(&arg).is_absolute() {
            parts.clear();
        } else if parts.is_empty() {
            if !arg.starts_with('-') && arg.to_ascii_lowercase().ends_with(".pdf") {
                files.push(arg);
            }
            continue;
        }
        let complete = arg.to_ascii_lowercase().ends_with(".pdf");
        parts.push(arg);
        if complete {
            files.push(parts.join(" "));
            parts.clear();
        }
    }
    files
}

#[cfg(test)]
mod startup_tests {
    use super::startup_pdfs;
    #[test]
    fn unquoted_korean_filename_with_spaces() {
        let dir=tempfile::tempdir().unwrap();
        let path=dir.path().join("한글 문서 최종.PDF");
        std::fs::write(&path,b"fixture").unwrap();
        let name=path.to_str().unwrap();
        assert_eq!(startup_pdfs(name.split(' ').map(str::to_owned)),[name]);
        assert_eq!(startup_pdfs([name.to_string()].into_iter()),[name]);
        let missing=dir.path().join("없는 파일.pdf");
        let missing=missing.to_str().unwrap();
        assert_eq!(startup_pdfs(missing.split(' ').map(str::to_owned)),[missing]);
    }
    #[test]
    fn hyphen_inside_absolute_path_is_part_of_filename() {
        let dir=tempfile::tempdir().unwrap();
        let path=dir.path().join("한글 폴더").join("보고서 - 최종.pdf");
        let name=path.to_str().unwrap();
        let args=std::iter::once("--open").chain(name.split(' ')).map(str::to_owned);
        assert_eq!(startup_pdfs(args),[name]);
    }
    #[test]
    fn separate_paths_and_options_stay_separate(){
        let args=["--open","first document.pdf","second.pdf"];
        assert_eq!(startup_pdfs(args.into_iter().map(str::to_owned)),["first document.pdf","second.pdf"]);
        assert!(startup_pdfs(std::iter::empty()).is_empty());
    }
    #[test]
    fn multiple_absolute_paths_preserve_spaces_and_order() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("회의 자료 - 최종.PDF");
        let second = dir.path().join("다음 문서.pdf");
        let (a, b) = (first.to_str().unwrap(), second.to_str().unwrap());
        let args = a.split(' ').chain(["--open", b, "relative.pdf"]);
        assert_eq!(startup_pdfs(args.map(str::to_owned)), [a, b, "relative.pdf"]);
    }
}
#[tauri::command]
fn pending_files(state: tauri::State<'_, PendingFiles>) -> Vec<String> {
    let mut files = state.0.lock().unwrap_or_else(|error| error.into_inner());
    std::mem::take(&mut *files)
}
// 저장하지 않은 편집본을 보관하는 앱 로컬 데이터 폴더입니다. 실제 입출력은 PDF 작업기가 처리합니다.
#[tauri::command]
fn recovery_dir(app: tauri::AppHandle) -> Result<String, String> {
    // UI 자동화 빌드는 실제 사용자 데이터 폴더에 복구본을 남기지 않습니다.
    #[cfg(feature = "ui-smoke")]
    if std::env::var("DALPDF_UI_DEBUG_PORT").is_ok() {
        return Err("UI 자동화 빌드에서는 복구 스냅샷을 사용하지 않습니다.".into());
    }
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("recovery").to_string_lossy().into_owned())
        .map_err(|error| error.to_string())
}
// UI 자동화 테스트 빌드(ui-smoke)에서만 테스트 API를 허용합니다.
#[tauri::command]
fn ui_test_enabled() -> bool {
    #[cfg(feature = "ui-smoke")]
    { std::env::var("DALPDF_UI_DEBUG_PORT").is_ok() }
    #[cfg(not(feature = "ui-smoke"))]
    { false }
}
#[tauri::command]
async fn pdf(app:tauri::AppHandle, request: engine::Request, state: tauri::State<'_, Worker>) -> Reply {
    let _guard=updater::begin_work(&app)?;
    let sender = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = mpsc::channel();
        sender
            .send(Job::Pdf(request, tx))
            .map_err(|_| "PDF 작업기가 종료되었습니다.".to_string())?;
        rx.recv()
            .map_err(|_| "PDF 응답을 받지 못했습니다.".to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn export_overview(app:tauri::AppHandle,request:assistant_export::Request,state:tauri::State<'_,Worker>)->Reply {
    let _guard=updater::begin_work(&app)?;
    let sender=state.0.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let (tx,rx)=mpsc::channel();
        sender.send(Job::Export(request,tx)).map_err(|_|"PDF 작업기가 종료되었습니다.".to_string())?;
        rx.recv().map_err(|_|"내보내기 응답을 받지 못했습니다.".to_string())?
    }).await.map_err(|e|e.to_string())?
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::Gate::default())
        .manage(updater::PendingUpdate::default())
        .setup(|app| {
            let base = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            } else {
                app.path().resource_dir()?
            };
            let cache = app.path().app_local_data_dir()?.join("models");
            let model = model_store::model_path(&base, &cache);
            app.manage(model_store::Store { base: base.clone(), cache });
            let translator = translation::Translator::new(base.clone(), model);
            if cfg!(target_os = "windows") {
                let gpu = std::fs::read(app.path().app_config_dir()?.join("gpu-acceleration.json")).ok()
                    .and_then(|bytes| serde_json::from_slice::<bool>(&bytes).ok()).unwrap_or(false);
                translator.gpu.store(gpu, std::sync::atomic::Ordering::SeqCst);
            }
            app.manage(translator);
            let (tx, rx) = mpsc::channel::<Job>();
            std::thread::Builder::new()
                .name("dalpdf-engine".into())
                .spawn(move || {
                    let engine = engine::bind(&engine::library_path(&base));
                    let mut session = None;
                    let mut tabs=std::collections::HashMap::new();
                    for job in rx {
                        let (result,reply) = match job {
                            Job::Pdf(request,reply)=>(match &engine {Ok(pdfium)=>engine::dispatch(pdfium,&mut session,&mut tabs,request),Err(e)=>Err(e.clone())},reply),
                            Job::Export(request,reply)=>(match &engine {Ok(pdfium)=>assistant_export::export(pdfium,request).map_err(engine::ApiError::from),Err(e)=>Err(e.clone())},reply),
                            #[cfg(target_os="windows")]
                            Job::PrintInfo(path,reply)=>(match &engine {Ok(pdfium)=>printing_windows::inspect(pdfium,&path,session.as_ref().and_then(|s|s.password())).map_err(engine::ApiError::from),Err(e)=>Err(e.clone())},reply),
                            #[cfg(target_os="windows")]
                            Job::Print(path,settings,reply)=>(match &engine {Ok(pdfium)=>printing_windows::print(pdfium,&path,settings,session.as_ref().and_then(|s|s.password())).map_err(engine::ApiError::from),Err(e)=>Err(e.clone())},reply),
                            #[cfg(target_os="macos")]
                            Job::PrintPassword(reply)=>(Ok(session.as_ref().and_then(|s|s.password()).map_or(serde_json::Value::Null,|p|serde_json::json!(p))),reply),
                        };
                        let _ = reply.send(result);
                    }
                })?;
            app.manage(Worker(tx));
            app.manage(PendingFiles(Mutex::new(
                startup_pdfs(std::env::args().skip(1)),
            )));
            // 창 설정은 tauri.conf.json 대신 여기서 만들며, 자동화 테스트가 명시적으로
            // DALPDF_UI_DEBUG_PORT를 지정한 경우에만 WebView2 DevTools 포트를 엽니다.
            let window = tauri::webview::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("DalPDF")
            .inner_size(1320., 900.)
            .min_inner_size(960., 650.)
            .background_color(tauri::window::Color(11, 16, 32, 255));
            #[cfg(all(target_os = "windows", feature = "ui-smoke"))]
            let window = if let Some(port) = std::env::var("DALPDF_UI_DEBUG_PORT").ok().and_then(|value| value.parse::<u16>().ok()) {
                window.additional_browser_args(&format!("--remote-debugging-port={port}"))
            } else {
                window
            };
            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pdf,
            export_overview,
            printing::print_document,
            pending_files,
            recovery_dir,
            ui_test_enabled,
            updater::check_update,
            updater::install_update,
            default_app::is_default_pdf_app,
            default_app::set_default_pdf_app,
            translation::translate,
            translation::assist,
            translation::get_acceleration,
            translation::set_acceleration,
            translation::cancel_translation
        ])
        .build(tauri::generate_context!())
        .expect("DalPDF 실행 실패")
        .run(|_app, _event| {
            if matches!(_event, tauri::RunEvent::Exit) {
                _app.state::<translation::Translator>().stop();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let files: Vec<_> = urls.iter().filter_map(|url| url.to_file_path().ok())
                    .map(|path| path.to_string_lossy().into_owned())
                    .filter(|path| path.to_ascii_lowercase().ends_with(".pdf"))
                    .collect();
                if !files.is_empty() {
                    _app.state::<PendingFiles>().0.lock()
                        .unwrap_or_else(|error| error.into_inner()).extend(files);
                    let _ = _app.emit("open-document", ());
                }
            }
        });
}
