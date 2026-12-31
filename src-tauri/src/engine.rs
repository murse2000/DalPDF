use base64::{engine::general_purpose::STANDARD, Engine};
use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Cursor, Write as _},
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use zeroize::Zeroizing;

// 프론트엔드가 암호 입력 대화상자와 오류 메시지를 구분할 수 있도록 구조화해 전달합니다.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum ApiError {
    Message { message: String },
    FileNotFound { message: String },
    PasswordRequired { path: String },
    PasswordIncorrect { path: String },
}

impl ApiError {
    pub fn message(message: impl Into<String>) -> Self {
        Self::Message { message: message.into() }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Message { message } | Self::FileNotFound { message } => f.write_str(message),
            Self::PasswordRequired { .. } => f.write_str("암호가 필요한 PDF입니다."),
            Self::PasswordIncorrect { .. } => f.write_str("암호가 올바르지 않습니다."),
        }
    }
}

impl std::error::Error for ApiError {}

impl From<&str> for ApiError {
    fn from(message: &str) -> Self {
        Self::message(message)
    }
}

impl From<String> for ApiError {
    fn from(message: String) -> Self {
        Self::Message { message }
    }
}

type Result<T> = std::result::Result<T, ApiError>;
fn err(e: impl std::fmt::Display) -> ApiError {
    ApiError::message(e.to_string())
}

fn password_error(path: &str, password: Option<&str>) -> ApiError {
    if password.is_some() {
        ApiError::PasswordIncorrect { path: path.to_string() }
    } else {
        ApiError::PasswordRequired { path: path.to_string() }
    }
}

fn open_document<'a>(pdfium: &'a Pdfium, path: &str, password: Option<&str>) -> Result<PdfDocument<'a>> {
    pdfium.load_pdf_from_file(path, password).map_err(|e| match e {
        PdfiumError::IoError(io) if io.kind()==std::io::ErrorKind::NotFound=>{
            let name=Path::new(path).file_name().unwrap_or_default().to_string_lossy();
            ApiError::FileNotFound { message: format!("‘{name}’ 파일을 찾을 수 없습니다. PDF 열기에서 파일을 다시 선택해 주세요.") }
        }
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
            password_error(path, password)
        }
        e => err(e),
    })
}

#[derive(Deserialize, Debug)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Open {
        path: String,
        password: Option<String>,
    },
    Info,
    Outline,
    TabRead { path:String, page:i32, width:Option<i32> },
    DocumentText { path: Option<String>, password: Option<String>, start: i32, count: i32 },
    TranslationBackground {
        page: i32,
        width: i32,
    },
    PageText {
        page: i32,
    },
    Render {
        page: i32,
        width: i32,
    },
    Objects {
        page: i32,
    },
    Annotations { page: i32 },
    AddHighlight { page: i32, boxes: Vec<[f32; 4]>, color: [u8; 3] },
    AddNote { page: i32, x: f32, y: f32, text: String },
    EditAnnotation { page: i32, index: usize, text: String },
    MoveAnnotation { page: i32, index: usize, x: f32, y: f32 },
    DeleteAnnotation { page: i32, index: usize },
    Text {
        page: i32,
        index: usize,
        text: String,
        font_path: Option<String>,
    },
    Image {
        page: i32,
        index: Option<usize>,
        path: String,
    },
    Transform {
        page: i32,
        index: usize,
        x: f32,
        y: f32,
        width: f32,
        height: f32,
    },
    RotateImage {
        page: i32,
        index: usize,
    },
    CropImage {
        page: i32,
        index: usize,
        left: u32,
        top: u32,
        width: u32,
        height: u32,
    },
    Delete {
        page: i32,
        index: usize,
    },
    RotatePage { page: i32, clockwise: bool },
    MovePage { from: i32, to: i32 },
    DeletePage { page: i32 },
    InsertBlankPage { index: i32 },
    SwitchTab { path:String },
    CloseTab { path:String },
    RecoveryFolders { dir:String },
    RecoveryStatus { dir: String },
    OpenRecovery { dir: String, password: Option<String> },
    WriteRecovery { dir: String },
    ClearRecovery { dir: String },
    SaveManaged { path:String, keep:usize, days:u32, mib:u32 },
    Save {
        path: String,
    },

    CopySource,
    ProtectedSource { operation: Box<Request> },
    WriteCopy { path: String, data: String, password: Option<String>, redaction:Option<(i32,[f64;4])> },
    PrintSnapshot { path: String },
    SaveTranslation {
        path: String,
        font: String,
        pages: Vec<TranslationPage>,
    },
    Extract {
        pages: String,
        path: String,
    },
    Merge {
        paths: Vec<String>,
        #[serde(default)]
        passwords: Vec<Option<String>>,
    },
    Undo,
    Redo,
    Search {
        query: String,
        start: i32,
    },
}

#[derive(Deserialize, Debug)]
pub struct TranslationLine {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub size: f32,
    pub color: [u8; 3],
}
#[derive(Deserialize, Debug)]
pub struct TranslationPage {
    pub page: i32,
    pub whole_page: bool,
    #[serde(default)]
    pub scanned: bool,
    pub masks: Vec<[f32; 4]>,
    pub lines: Vec<TranslationLine>,
}

fn verify_redaction(copy:&PdfDocument,page:i32,[x,y,w,h]:[f64;4])->Result<()>{
    let invalid="삭제 영역 검증에 실패하여 사본 저장을 중단했습니다.";
    for p in copy.pages().iter(){
        if p.objects().len()!=1 || !p.annotations().is_empty() || !p.text().map_err(err)?.all().is_empty()
            || p.objects().get(0).map_err(err)?.as_image_object().is_none(){return Err(invalid.into())}
    }
    let target=copy.pages().get(page).map_err(err)?;
    let object=target.objects().get(0).map_err(err)?;
    let pixels=object.as_image_object().ok_or(invalid)?.get_raw_image().map_err(err)?.to_rgb8();
    let (width,height)=(pixels.width() as f64,pixels.height() as f64);
    let (a,b,c,d)=((x*width).floor() as u32,(y*height).floor() as u32,((x+w)*width).ceil() as u32,((y+h)*height).ceil() as u32);
    if a>=c||b>=d||c>pixels.width()||d>pixels.height(){return Err(invalid.into())}
    for row in b..d{for col in a..c{
        if pixels.get_pixel(col,row).0!=[0,0,0]{return Err(invalid.into())}
    }}
    Ok(())
}

fn fingerprint(path:&str)->Option<[u8;32]> {
    use sha2::{Sha256,Digest};
    let mut hash=Sha256::new();
    std::io::copy(&mut fs::File::open(path).ok()?,&mut hash).ok()?;
    Some(hash.finalize().into())
}

pub struct Session<'a> {
    original:Option<[u8;32]>,
    pub doc: PdfDocument<'a>,
    path: String,
    // 마지막 Arc가 해제될 때 평문 암호를 0으로 덮어씁니다.
    password: Option<Arc<Zeroizing<String>>>,
    undo: Vec<tempfile::NamedTempFile>,
    redo: Vec<tempfile::NamedTempFile>,
    revision: u64,
    backing: Option<tempfile::NamedTempFile>,
}

fn bind_error(e: PdfiumError) -> ApiError {
    ApiError::message(format!("PDF 엔진을 불러오지 못했습니다: {e}"))
}

pub fn bind(path: &Path) -> Result<Pdfium> {
    Ok(Pdfium::new(Pdfium::bind_to_library(path).map_err(bind_error)?))
}

impl Session<'_> {
    pub fn password(&self) -> Option<&str> {
        self.password.as_deref().map(|value| value.as_str())
    }
}

#[cfg(test)]
pub(crate) fn test_pdfium() -> Pdfium {
    static INITIALIZE: std::sync::Once = std::sync::Once::new();
    // 테스트 프로세스에서 실제 번들 라이브러리를 한 번 확인하고 기존 바인딩을 공유합니다.
    INITIALIZE.call_once(|| {
        bind(&library_path(Path::new(env!("CARGO_MANIFEST_DIR"))))
            .expect("테스트용 PDFium 라이브러리를 불러오지 못했습니다.");
    });
    Pdfium::default()
}

fn backup_prefix(target:&Path)->String {
    use sha2::{Digest,Sha256};
    let key=Sha256::digest(target.file_name().unwrap_or_default().as_encoded_bytes());
    format!("DalPDF-backup-{key:x}-")
}

// 같은 폴더에서 같은 원본에 대해 생성한 사본만 관리하고 가장 최근 사본은 유지한다.
fn prune_backups(target:&Path,newest:&Path,keep:usize,days:u32,mib:u32) {
    let prefix=backup_prefix(target);
    let Some(dir)=target.parent() else {return};
    let Ok(items)=fs::read_dir(dir) else {return};
    let mut entries:Vec<_>=items.flatten().filter_map(|entry|{
        let name=entry.file_name();
        let id=name.to_str()?.strip_prefix(&prefix)?.strip_suffix(".pdf")?;
        if id.len()!=6 || !id.bytes().all(|c|c.is_ascii_alphanumeric()) || !entry.file_type().ok()?.is_file(){return None;}
        let meta=entry.metadata().ok()?;
        Some((entry.path(),meta.modified().ok()?,meta.len()))
    }).collect();
    entries.sort_by_key(|(path,time,_)|std::cmp::Reverse((path==newest,*time)));
    let mut total=0u64;
    for (i,(path,time,size)) in entries.into_iter().enumerate(){
        total=total.saturating_add(size);
        let expired=days!=0 && time.elapsed().is_ok_and(|age|age.as_secs()>86400*u64::from(days));
        if path!=newest && (i>=keep || expired || (mib!=0 && total>u64::from(mib)*1048576)){
            let _=fs::remove_file(path);
        }
    }
}

fn snapshot(doc: &PdfDocument) -> Result<tempfile::NamedTempFile> {
    let file = tempfile::NamedTempFile::new().map_err(err)?;
    doc.save_to_file(file.path()).map_err(err)?;
    Ok(file)
}

// 같은 디렉터리에 완성본을 쓰고 재열기를 검증한 후 교체합니다.
// PDFium은 암호 문서를 저장할 때 원본 암호화를 유지하므로 검증에도 같은 암호를 사용합니다.
fn save_atomic(pdfium: &Pdfium, doc: &PdfDocument, path: &str, password: Option<&str>) -> Result<()> {
    let target = Path::new(path);
    let dir = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    doc.save_to_file(file.path()).map_err(err)?;
    file.as_file().sync_all().map_err(err)?;
    {
        let check = pdfium.load_pdf_from_file(file.path(), password).map_err(err)?;
        if password.is_some_and(|p| !p.is_empty()) && pdfium.load_pdf_from_file(file.path(), None).is_ok() {
            return Err("암호 보호를 유지할 수 없어 저장하지 않았습니다.".into());
        }
        if check.pages().len() != doc.pages().len() {
            return Err("저장 결과의 페이지 수가 일치하지 않습니다.".into());
        }
    }
    file.persist(target).map_err(|e|format!("저장 파일 교체 실패: {e}"))?;
    Ok(())
}

const RECOVERY_VERSION: u32 = 1;
const RECOVERY_PDF: &str = "document.pdf";
const RECOVERY_META: &str = "meta.json";

// 저장하지 않은 편집본을 앱 데이터 폴더에 보관해 비정상 종료 뒤 복구할 수 있게 합니다.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct RecoveryMeta {
    pub version: u32,
    pub original_path: String,
    pub saved_at: u64,
    pub pages: i32,
    pub encrypted: bool,
}

fn recovery_paths(dir: &str) -> Result<(PathBuf, PathBuf)> {
    if dir.trim().is_empty() {
        return Err("복구 경로가 비어 있습니다.".into());
    }
    let base = PathBuf::from(dir);
    Ok((base.join(RECOVERY_PDF), base.join(RECOVERY_META)))
}

fn read_recovery(dir: &str) -> Result<Option<(RecoveryMeta, PathBuf)>> {
    let (document, meta_path) = recovery_paths(dir)?;
    let Ok(text) = fs::read_to_string(&meta_path) else {
        return Ok(None);
    };
    let Ok(meta) = serde_json::from_str::<RecoveryMeta>(&text) else {
        return Ok(None);
    };
    if meta.version != RECOVERY_VERSION || meta.original_path.trim().is_empty() || meta.pages <= 0 {
        return Ok(None);
    }
    let valid = fs::metadata(&document)
        .map(|info| info.is_file() && info.len() > 0)
        .unwrap_or(false);
    Ok(valid.then_some((meta, document)))
}

fn write_recovery(pdfium: &Pdfium, session: &Session, dir: &str) -> Result<()> {
    let (document, meta_path) = recovery_paths(dir)?;
    fs::create_dir_all(Path::new(dir)).map_err(err)?;
    let document_text = document.to_string_lossy();
    save_atomic(pdfium, &session.doc, document_text.as_ref(), session.password())?;
    let meta = RecoveryMeta {
        version: RECOVERY_VERSION,
        original_path: session.path.clone(),
        saved_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_secs())
            .unwrap_or(0),
        pages: session.doc.pages().len(),
        encrypted: session.password.is_some(),
    };
    let text = serde_json::to_string_pretty(&meta).map_err(err)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    file.write_all(text.as_bytes()).map_err(err)?;
    file.as_file().sync_all().map_err(err)?;
    file.persist(&meta_path).map_err(err)?;
    Ok(())
}

fn clear_recovery(dir: &str) -> Result<()> {
    let (document, meta_path) = recovery_paths(dir)?;
    for path in [document, meta_path] {
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(err(error)),
        }
    }
    // 다른 파일이 남아 있으면 디렉터리를 유지합니다.
    let _ = fs::remove_dir(Path::new(dir));
    Ok(())
}

pub fn page_range(input: &str, count: i32) -> Result<Vec<i32>> {
    let mut result = Vec::new();
    for part in input.split(',') {
        let parts: Vec<_> = part.trim().split('-').collect();
        if parts.is_empty() || parts.len() > 2 {
            return Err("페이지 범위를 확인하세요. 예: 1-3, 5".into());
        }
        let a: i32 = parts[0]
            .trim()
            .parse()
            .map_err(|_| "페이지 번호를 입력하세요.")?;
        let b: i32 = if parts.len() == 2 {
            parts[1]
                .trim()
                .parse()
                .map_err(|_| "페이지 범위를 확인하세요.")?
        } else {
            a
        };
        if a == 0 || b < a || b > count {
            return Err(format!("1~{count} 범위의 페이지를 입력하세요.").into());
        }
        for p in a..=b {
            if !result.contains(&(p - 1)) {
                result.push(p - 1);
            }
        }
    }
    if result.is_empty() {
        return Err("추출할 페이지가 없습니다.".into());
    }
    Ok(result)
}

fn info(s: &Session) -> Result<Value> {
    // PDFium의 페이지 크기는 회전이 반영된 가로·세로 값입니다.
    let sizes: Vec<_> = s
        .doc
        .pages()
        .page_sizes()
        .map_err(err)?
        .iter()
        .map(|r| json!({"width":r.width().value,"height":r.height().value}))
        .collect();
    let structure = json!({
        "bookmarks": s.doc.bookmarks().iter().count(),
        "forms": s.doc.form().is_some(),
        "signatures": s.doc.signatures().len(),
    });
    Ok(
        json!({"path":s.path,"pages":sizes,"undo":!s.undo.is_empty(),"redo":!s.redo.is_empty(),"revision":s.revision,"editable":s.doc.permissions().can_modify_document_content().map_err(err)?,"encrypted":s.password.is_some(),"structure":structure}),
    )
}

fn hide_text(object: &mut PdfPageObject<'_>) -> Result<()> {
    if let Some(text) = object.as_text_object_mut() {
        let mode = match text.render_mode() {
            PdfPageTextRenderMode::FilledUnstrokedClipping
            | PdfPageTextRenderMode::StrokedUnfilledClipping
            | PdfPageTextRenderMode::FilledThenStrokedClipping
            | PdfPageTextRenderMode::InvisibleClipping => PdfPageTextRenderMode::InvisibleClipping,
            _ => PdfPageTextRenderMode::Invisible,
        };
        text.set_render_mode(mode).map_err(err)?;
    } else if let Some(group) = object.as_x_object_form_object() {
        for mut child in group.iter() {
            hide_text(&mut child)?;
        }
    }
    Ok(())
}

pub fn dispatch<'a>(pdfium:&'a Pdfium, active:&mut Option<Session<'a>>, tabs:&mut std::collections::HashMap<String,Session<'a>>, request:Request)->Result<Value>{
    if let Request::Save{path}|Request::SaveManaged{path,..}=&request{
        if tabs.keys().any(|p|same_target(p,path)){return Err("다른 탭에서 사용 중인 파일입니다.".into())}
    }
    let mut next=None;
    let result=match request {
        Request::TabRead{path,page,width}=>{
            let req=match width {Some(width)=>Request::Render{page,width},None=>Request::DocumentText{path:None,password:None,start:page,count:8}};
            if active.as_ref().is_some_and(|s|s.path==path){return handle(pdfium,active,req)}
            let mut other=Some(tabs.remove(&path).ok_or("열려 있는 문서가 없습니다.")?);
            let result=handle(pdfium,&mut other,req);
            if let Some(session)=other{tabs.insert(path,session);}
            return result
        }
        Request::CloseTab{path}=>{
            if active.as_ref().is_some_and(|s|s.path==path){*active=None;}else{tabs.remove(&path);}
            return Ok(Value::Null)
        }
        Request::SwitchTab{path}=>{
            let tab=tabs.get(&path).ok_or("열려 있는 탭이 없습니다.")?;
            let result=info(tab)?;
            next=tabs.remove(&path);
            result
        }
        Request::Open{..}|Request::OpenRecovery{..}=>handle(pdfium,&mut next,request)?,
        Request::RecoveryFolders{dir}=>{
            let mut paths=Vec::new();
            if let Ok(items)=fs::read_dir(dir){
                for entry in items.flatten(){
                    if entry.file_type().is_ok_and(|t|t.is_dir()) && entry.file_name().to_string_lossy().starts_with("tab-") && entry.path().join(RECOVERY_META).is_file(){
                        paths.push(entry.path());
                    }
                }
            }
            return Ok(json!(paths))
        }
        _=>return handle(pdfium,active,request),
    };
    if let Some(previous)=active.take(){
        tabs.insert(previous.path.clone(),previous);
    }
    *active=next;
    Ok(result)
}

pub fn handle<'a>(
    pdfium: &'a Pdfium,
    state: &mut Option<Session<'a>>,
    req: Request,
) -> Result<Value> {
    let req = match req {
        Request::ProtectedSource { operation } => {
            let s=state.as_ref().ok_or("PDF를 먼저 열어 주세요.")?;
            let output=match *operation {
                Request::Extract { pages, path } => extract_document(pdfium,s,&pages,&path)?,
                Request::SaveTranslation { font, pages, path } => translation_document(pdfium,s,&path,&font,&pages)?,
                _ => return Err("지원하지 않는 작업입니다.".into()),
            };
            return Ok(json!(STANDARD.encode(output.save_to_bytes().map_err(err)?)));
        }
        Request::Open { path, password } => {
            let doc = open_document(pdfium, &path, password.as_deref())?;
            if doc.pages().is_empty() {
                return Err("페이지가 없는 PDF입니다.".into());
            }
            let password = password.map(|value| Arc::new(Zeroizing::new(value)));
            let next = Session {
                original:fingerprint(&path),doc,
                path,
                password,
                undo: Vec::new(),
                redo: Vec::new(),
                revision: 0,
                backing: None,
            };
            let result = info(&next)?;
            *state = Some(next);
            return Ok(result);
        }
        Request::RecoveryStatus { dir } => {
            let status = match read_recovery(&dir) {
                Ok(Some((meta, _))) => serde_json::to_value(meta).map_err(err)?,
                _ => Value::Null,
            };
            return Ok(status);
        }
        Request::ClearRecovery { dir } => {
            clear_recovery(&dir)?;
            return Ok(json!(true));
        }
        Request::OpenRecovery { dir, password } => {
            let (meta, document) = read_recovery(&dir)?.ok_or("복구할 편집본이 없습니다.")?;
            let document_text = document.to_string_lossy();
            let doc = match open_document(pdfium, document_text.as_ref(), password.as_deref()) {
                Ok(doc) => doc,
                Err(ApiError::PasswordRequired { .. } | ApiError::PasswordIncorrect { .. }) => {
                    return Err(password_error(&meta.original_path, password.as_deref()));
                }
                Err(error) => return Err(error),
            };
            if doc.pages().is_empty() {
                return Err("복구할 편집본에 페이지가 없습니다.".into());
            }
            let password = password.map(|value| Arc::new(Zeroizing::new(value)));
            let next = Session {
                doc,
                original:None,path: meta.original_path,
                password,
                undo: Vec::new(),
                redo: Vec::new(),
                revision: 0,
                backing: None,
            };
            let result = info(&next)?;
            *state = Some(next);
            return Ok(result);
        }
        other => other,
    };
    let s = state.as_mut().ok_or("PDF를 먼저 열어 주세요.")?;
    // Arc 복제라 요청마다 평문 암호를 새로 할당하지 않습니다.
    let secret = s.password.clone();
    let password = secret.as_deref().map(|value| value.as_str());
    match req {
        Request::Info => info(s),
        Request::CopySource => {
            if !s.doc.permissions().can_extract_text_and_graphics().map_err(err)? || !s.doc.permissions().can_modify_document_content().map_err(err)? {
                return Err("내용 추출 및 편집 권한이 필요합니다.".into());
            }
            if s.password.is_some() {
                let mut copy=pdfium.create_new_pdf().map_err(err)?;
                for i in 0..s.doc.pages().len() {
                    copy.pages_mut().copy_page_from_document(&s.doc,i,i).map_err(err)?;
                }
                return Ok(json!(STANDARD.encode(copy.save_to_bytes().map_err(err)?)));
            }
            Ok(json!(STANDARD.encode(s.doc.save_to_bytes().map_err(err)?)))
        }
        Request::WriteRecovery { dir } => {
            write_recovery(pdfium, s, &dir)?;
            Ok(json!(true))
        }
        Request::DocumentText { path, password: file_password, start, count } => {
            let external = match path.as_deref() {
                Some(p) => Some(open_document(pdfium, p, file_password.as_deref())?),
                None => None,
            };
            let document = external.as_ref().unwrap_or(&s.doc);
            if !document.permissions().can_extract_text_and_graphics().map_err(err)? { return Err("문서의 텍스트 추출 권한이 없습니다.".into()); }
            let total = document.pages().len();
            if start < 0 || start >= total || !(1..=8).contains(&count) { return Err("텍스트를 읽을 페이지 범위를 확인하세요.".into()); }
            let mut pages = Vec::new();
            for page in start..(start + count).min(total) {
                pages.push(json!({"page":page,"text":document.pages().get(page).map_err(err)?.text().map_err(err)?.all()}));
            }
            Ok(json!({"total":total,"pages":pages}))
        },
        Request::Render { page, width } => {
            let page = s.doc.pages().get(page).map_err(err)?;
            let bitmap = page
                .render_with_config(
                    &PdfRenderConfig::new()
                        .set_target_width(width.clamp(120, 2600))
                        .set_maximum_height(4000),
                )
                .map_err(err)?;
            let image = bitmap.as_image().map_err(err)?;
            let mut bytes = Cursor::new(Vec::new());
            image
                .write_to(&mut bytes, image::ImageFormat::Png)
                .map_err(err)?;
            Ok(json!(format!(
                "data:image/png;base64,{}",
                STANDARD.encode(bytes.into_inner())
            )))
        }
        Request::TranslationBackground { page, width } => {
            if !s.doc.permissions().can_extract_text_and_graphics().map_err(err)? {
                return Err("문서의 텍스트 추출 권한이 없습니다.".into());
            }
            // 표시용 한 페이지만 복제하므로 원본과 편집 이력은 바뀌지 않습니다.
            let mut copy = pdfium.create_new_pdf().map_err(err)?;
            copy.pages_mut()
                .copy_page_from_document(&s.doc, page, 0)
                .map_err(err)?;
            let mut page = copy.pages().get(0).map_err(err)?;
            for mut object in page.objects().iter() {
                hide_text(&mut object)?;
            }
            page.regenerate_content().map_err(err)?;
            let bitmap = page
                .render_with_config(
                    &PdfRenderConfig::new()
                        .set_target_width(width.clamp(120, 2600))
                        .set_maximum_height(4000),
                )
                .map_err(err)?;
            let mut bytes = Cursor::new(Vec::new());
            bitmap
                .as_image()
                .map_err(err)?
                .write_to(&mut bytes, image::ImageFormat::Png)
                .map_err(err)?;
            Ok(json!(format!(
                "data:image/png;base64,{}",
                STANDARD.encode(bytes.into_inner())
            )))
        }
        Request::Outline => {
            let entries:Vec<_>=s.doc.bookmarks().iter().map(|b|{
                let mut depth=0;
                let mut parent=b.parent();
                while let Some(p)=parent{depth+=1;if depth>=32{break}parent=p.parent();}
                json!({"depth":depth,"title":b.title().unwrap_or_default(),"page":b.destination().and_then(|d|d.page_index().ok())})
            }).collect();
            Ok(json!(entries))
        }
        Request::PageText { page } => {
            if !s.doc.permissions().can_extract_text_and_graphics().map_err(err)? {
                return Err("문서의 텍스트 추출 권한이 없습니다.".into());
            }
            let page = s.doc.pages().get(page).map_err(err)?;
            let text = page.text().map_err(err)?;
            let config = PdfRenderConfig::new().set_target_width(10000);
            let pixel_height = (10000. * page.height().value / page.width().value).round();
            let mut chars = Vec::new();
            for c in text.chars().iter() {
                let Some(value) = c.unicode_string() else {
                    continue;
                };
                let bounds = c
                    .loose_bounds()
                    .or_else(|_| c.tight_bounds())
                    .map_err(err)?;
                let a = page
                    .points_to_pixels(bounds.left(), bounds.top(), &config)
                    .map_err(err)?;
                let b = page
                    .points_to_pixels(bounds.right(), bounds.bottom(), &config)
                    .map_err(err)?;
                let color = if c.is_generated().map_err(err)? {
                    None
                } else {
                    let color = c.fill_color().map_err(err)?;
                    Some(format!(
                        "rgb({},{},{})",
                        color.red(),
                        color.green(),
                        color.blue()
                    ))
                };
                chars.push(json!({"text":value,"color":color,"size":c.scaled_font_size().value,"box":[a.0.min(b.0) as f32 / 10000., a.1.min(b.1) as f32 / pixel_height,
                    (a.0-b.0).abs() as f32 / 10000., (a.1-b.1).abs() as f32 / pixel_height]}));
            }
            Ok(json!({"chars":chars}))
        }
        Request::Annotations { page } => {
            let page = s.doc.pages().get(page).map_err(err)?;
            let mut annotations = Vec::new();
            for index in page.annotations().as_range() {
                let annotation = page.annotations().get(index).map_err(err)?;
                let kind = match annotation.annotation_type() {
                    PdfPageAnnotationType::Highlight => "highlight",
                    PdfPageAnnotationType::Text => "note",
                    _ => continue,
                };
                let display = annotation_display(&page, annotation.bounds().map_err(err)?)?;
                let mut boxes = Vec::new();
                for quad in annotation.attachment_points().iter() {
                    boxes.push(annotation_display(&page, quad.to_rect())?);
                }
                annotations.push(json!({"index":index,"kind":kind,"text":annotation.contents().unwrap_or_default(),
                    "display":display,"boxes":boxes}));
            }
            Ok(json!({"annotations":annotations}))
        }
        Request::Objects { page } => {
            let page = s.doc.pages().get(page).map_err(err)?;
            let mut result = Vec::new();
            for (index, obj) in page.objects().iter().enumerate() {
                let kind = match obj.object_type() {
                    PdfPageObjectType::Text => "text",
                    PdfPageObjectType::Image => "image",
                    PdfPageObjectType::XObjectForm => "group",
                    _ => continue,
                };
                let bounds = obj.bounds().map_err(err)?;
                let config = PdfRenderConfig::new().set_target_width(10000);
                let a = page
                    .points_to_pixels(bounds.left(), bounds.top(), &config)
                    .map_err(err)?;
                let b = page
                    .points_to_pixels(bounds.right(), bounds.bottom(), &config)
                    .map_err(err)?;
                let pixel_height = (10000. * page.height().value / page.width().value).round();
                let display = [
                    a.0.min(b.0) as f32 / 10000.,
                    a.1.min(b.1) as f32 / pixel_height,
                    (a.0 - b.0).abs() as f32 / 10000.,
                    (a.1 - b.1).abs() as f32 / pixel_height,
                ];
                let text = obj.as_text_object().map(|t| t.text());
                let font = obj.as_text_object().map(|t| t.font().name());
                let pixels = obj
                    .as_image_object()
                    .and_then(|i| Some((i.width().ok()?, i.height().ok()?)));
                result.push(json!({"index":index,"kind":kind,"text":text,"font":font,"x":bounds.left().value,"y":bounds.bottom().value,"width":bounds.to_rect().width().value,"height":bounds.to_rect().height().value,"pixels":pixels,"display":display}));
            }
            Ok(json!({"objects":result,"rotation":format!("{:?}",page.rotation().map_err(err)?)}))
        }
        Request::SaveTranslation { path, font, pages } => {
            save_translation(pdfium, s, &path, &font, &pages)?;
            Ok(json!(true))
        }
        Request::PrintSnapshot { path } => {
            let permissions = s.doc.permissions();
            if !permissions.can_print_high_quality().map_err(err)? && !permissions.can_print_only_low_quality().map_err(err)? {
                return Err("이 PDF는 인쇄가 허용되지 않습니다.".into());
            }
            let target = Path::new(&path);
            if target == Path::new(&s.path) || target.canonicalize().ok().zip(Path::new(&s.path).canonicalize().ok()).is_some_and(|(a,b)| a==b) {
                return Err("인쇄용 사본은 원본과 다른 경로여야 합니다.".into());
            }
            save_atomic(pdfium, &s.doc, &path, password)?;
            Ok(json!({"saved":true}))
        }
        Request::WriteCopy { path, data, password,redaction } => {
            let target = Path::new(&path);
            if target.exists() {return Err("새 파일 이름을 선택하세요.".into());}
            let bytes = STANDARD.decode(data).map_err(err)?;
            match target.extension().and_then(|v| v.to_str()).map(str::to_ascii_lowercase).as_deref() {
                Some("pdf") => {
                    let copy = pdfium.load_pdf_from_byte_slice(&bytes, password.as_deref()).map_err(err)?;
                    if let Some((page,rect))=redaction{
                        verify_redaction(&copy,page,rect)?;
                    }
                    if copy.pages().is_empty() || (password.is_some() && pdfium.load_pdf_from_byte_slice(&bytes,None).is_ok()) {
                        return Err("PDF 보호 또는 내용 검증에 실패했습니다.".into());
                    }
                }
                Some("xlsx") if bytes.starts_with(b"PK") => (),
                _ => return Err("잘못된 출력 형식입니다.".into()),
            }
            let mut file = tempfile::NamedTempFile::new_in(target.parent().ok_or("경로 오류")?).map_err(err)?;
            file.write_all(&bytes).map_err(err)?;
            file.as_file().sync_all().map_err(err)?;
            file.persist_noclobber(target).map_err(err)?;
            Ok(json!(true))
        }
        Request::Save { path } => handle(pdfium,state,Request::SaveManaged{path,keep:5,days:0,mib:0}),
        Request::SaveManaged { path,keep,days,mib } => {
            if same_target(&path,&s.path) && (s.original.is_none() || fingerprint(&path)!=s.original){
                return Err("원본이 변경되었거나 복구본입니다. 다른 이름으로 저장하세요.".into());
            }
            let mut backup_path=None;
            let target = Path::new(&path);
            if !s.doc.signatures().is_empty() && same_target(&path,&s.path) {
                return Err("서명 원본과 다른 이름으로 저장하세요.".into());
            }
            if target.exists() {
                let mut backup = tempfile::Builder::new().prefix(&backup_prefix(target)).suffix(".pdf")
                    .tempfile_in(target.parent().ok_or("경로 오류")?).map_err(err)?;
                std::io::copy(&mut fs::File::open(target).map_err(err)?, &mut backup).map_err(err)?;
                backup.as_file().sync_all().map_err(err)?;
                backup_path=Some(backup.keep().map_err(|e|format!("백업 보존 실패: {e}"))?.1);
                // Windows에서는 열린 원본의 파일 핸들을 먼저 놓아야 교체할 수 있습니다.
                if cfg!(windows) {
                    let backing = snapshot(&s.doc)?;
                    s.doc = pdfium.load_pdf_from_file(backing.path(), password).map_err(err)?;
                    s.backing = Some(backing);
                }
            }
            save_atomic(pdfium, &s.doc, &path, password)?;
            if let Some(newest)=backup_path {
                prune_backups(target,&newest,keep.clamp(1,100),days,mib);
            }
            s.original=fingerprint(&path);
            s.path = path;
            info(s)
        }
        Request::Extract { pages, path } => {
            let out = extract_document(pdfium,s,&pages,&path)?;
            save_atomic(pdfium, &out, &path, None)?;
            Ok(json!(true))
        }
        Request::Undo | Request::Redo => {
            let undo = matches!(req, Request::Undo);
            let stack = if undo { &mut s.undo } else { &mut s.redo };
            let file = stack.last().ok_or("되돌릴 작업이 없습니다.")?;
            let doc = pdfium.load_pdf_from_file(file.path(), password).map_err(err)?;
            let current = snapshot(&s.doc)?;
            s.doc = doc;
            // 열린 파일을 이력에서 유지해 Windows에서도 수명을 보장합니다.
            let restored = stack.pop().unwrap();
            if undo {
                s.redo.push(current);
            } else {
                s.undo.push(current);
            }
            s.revision += 1;
            let result = info(s);
            s.backing = Some(restored);
            result
        }
        Request::Search { query, start } => {
            if query.trim().is_empty() {
                return Ok(Value::Null);
            }
            if !s.doc.permissions().can_extract_text_and_graphics().map_err(err)? {
                return Err("문서의 텍스트 추출 권한이 없습니다.".into());
            }
            let q = query.to_lowercase();
            let count = s.doc.pages().len();
            for offset in 0..count {
                let n = ((start as u32 + offset as u32) % count as u32) as i32;
                let page = s.doc.pages().get(n).map_err(err)?;
                let text = page.text().map_err(err)?.all();
                if text.to_lowercase().contains(&q) {
                    return Ok(json!({"page":n}));
                }
            }
            Ok(Value::Null)
        }
        req => {
            let annotation_edit = matches!(&req, Request::AddHighlight { .. } | Request::AddNote { .. }
                | Request::EditAnnotation { .. } | Request::MoveAnnotation { .. } | Request::DeleteAnnotation { .. });
            let allowed = if annotation_edit {
                s.doc.permissions().can_add_or_modify_text_annotations()
            } else {
                s.doc.permissions().can_modify_document_content()
            }.map_err(err)?;
            if !allowed {
                return Err("문서의 내용 수정 권한이 없습니다.".into());
            }
            let before = snapshot(&s.doc)?;
            match mutate(pdfium, &mut s.doc, req) {
                Ok(()) => {
                    s.undo.push(before);
                    if s.undo.len() > 20 {
                        s.undo.remove(0);
                    }
                    s.redo.clear();
                    s.revision += 1;
                    info(s)
                }
                Err(e) => {
                    s.doc = pdfium
                        .load_pdf_from_file(before.path(), password)
                        .map_err(err)?;
                    s.backing = Some(before);
                    Err(e)
                }
            }
        }
    }
}

// UI 정규화 좌표와 PDF 좌표는 PDFium 변환을 사용하여 회전 페이지도 동일하게 처리합니다.
fn annotation_bounds(page: &PdfPage, display: [f32; 4]) -> Result<PdfRect> {
    let [x,y,w,h] = display;
    if !display.iter().all(|v| v.is_finite()) || x<0. || y<0. || w<=0. || h<=0. || x+w>1.001 || y+h>1.001 {
        return Err("주석 위치와 크기를 확인하세요.".into());
    }
    let config = PdfRenderConfig::new().set_target_width(10000);
    let height = (10000. * page.height().value / page.width().value).round();
    let a = page.pixels_to_points((x*10000.).round() as i32,(y*height).round() as i32,&config).map_err(err)?;
    let b = page.pixels_to_points(((x+w)*10000.).round() as i32,((y+h)*height).round() as i32,&config).map_err(err)?;
    Ok(PdfRect::new_from_values(a.1.value.min(b.1.value),a.0.value.min(b.0.value),a.1.value.max(b.1.value),a.0.value.max(b.0.value)))
}
fn annotation_display(page: &PdfPage, bounds: PdfRect) -> Result<[f32;4]> {
    let config = PdfRenderConfig::new().set_target_width(10000);
    let height = (10000. * page.height().value / page.width().value).round();
    let a = page.points_to_pixels(bounds.left(),bounds.top(),&config).map_err(err)?;
    let b = page.points_to_pixels(bounds.right(),bounds.bottom(),&config).map_err(err)?;
    Ok([a.0.min(b.0) as f32/10000.,a.1.min(b.1) as f32/height,(a.0-b.0).abs() as f32/10000.,(a.1-b.1).abs() as f32/height])
}
fn editable_annotation(annotation: &PdfPageAnnotation) -> Result<()> {
    if matches!(annotation.annotation_type(), PdfPageAnnotationType::Text | PdfPageAnnotationType::Highlight) { Ok(()) }
    else { Err("형광펜과 메모만 수정할 수 있습니다.".into()) }
}

fn extract_document<'a>(pdfium:&'a Pdfium,s:&Session,pages:&str,path:&str)->Result<PdfDocument<'a>> {
    if !s.doc.permissions().can_assemble_document().map_err(err)? {
        return Err("문서의 페이지 추출 권한이 없습니다.".into());
    }
    if same_target(path,&s.path) {
        return Err("쪼갠 PDF는 다른 이름으로 저장하세요.".into());
    }
    let indices = page_range(pages, s.doc.pages().len())?;
    let mut out = pdfium.create_new_pdf().map_err(err)?;
    for p in indices {
        let end = out.pages().len();
        out.pages_mut()
            .copy_page_from_document(&s.doc, p, end)
            .map_err(err)?;
    }
    Ok(out)
}

fn same_target(a:&str,b:&str)->bool {
    Path::new(a)==Path::new(b) || Path::new(a).canonicalize().ok()
        .zip(Path::new(b).canonicalize().ok()).is_some_and(|(x,y)|x==y)
}

fn save_translation(
    pdfium: &Pdfium,
    session: &Session,
    path: &str,
    font: &str,
    pages: &[TranslationPage],
) -> Result<()> {
    let output=translation_document(pdfium,session,path,font,pages)?;
    save_atomic(pdfium, &output, path, None)
}

fn translation_document<'a>(pdfium:&'a Pdfium, session:&Session, path:&str, font:&str, pages:&[TranslationPage]) -> Result<PdfDocument<'a>> {
    if same_target(path,&session.path) {
        return Err("번역 PDF는 원본과 다른 이름으로 저장하세요.".into());
    }
    if !session.doc.permissions().can_extract_text_and_graphics().map_err(err)? {
        return Err("문서의 텍스트 추출 권한이 없습니다.".into());
    }
    let font_bytes: &[u8] = match font {
        "gothic" => include_bytes!("../../public/fonts/sans.ttf"),
        "serif" => include_bytes!("../../public/fonts/serif.ttf"),
        _ => return Err("지원하지 않는 번역 글꼴입니다.".into()),
    };
    let mut indices = std::collections::HashSet::new();
    if pages.is_empty() {
        return Err("저장할 번역문이 없습니다.".into());
    }
    for page in pages {
        if page.page < 0 || page.page >= session.doc.pages().len() || !indices.insert(page.page) {
            return Err("번역 페이지 번호가 올바르지 않습니다.".into());
        }
        if page.lines.iter().any(|l| {
            ![l.x, l.y, l.width, l.size].iter().all(|v| v.is_finite())
                || l.size <= 0.
                || l.size > 256.
                || l.width <= 0.
        }) || page.masks.iter().flatten().any(|v| !v.is_finite())
        {
            return Err("번역문 배치 값이 올바르지 않습니다.".into());
        }
    }
    let mut output = pdfium.create_new_pdf().map_err(err)?;
    let font = output
        .fonts_mut()
        .load_true_type_from_bytes(font_bytes, true)
        .map_err(err)?;
    for n in 0..session.doc.pages().len() {
        let Some(translation) = pages.iter().find(|p| p.page == n) else {
            let end = output.pages().len();
            output
                .pages_mut()
                .copy_page_from_document(&session.doc, n, end)
                .map_err(err)?;
            continue;
        };
        let source = session.doc.pages().get(n).map_err(err)?;
        let (width, height) = (source.width(), source.height());
        let config = PdfRenderConfig::new()
            .set_target_width(1800)
            .set_maximum_height(4000);
        let mut copy = pdfium.create_new_pdf().map_err(err)?;
        copy.pages_mut()
            .copy_page_from_document(&session.doc, n, 0)
            .map_err(err)?;
        let mut background_page = copy.pages().get(0).map_err(err)?;
        for mut object in background_page.objects().iter() {
            hide_text(&mut object)?;
        }
        background_page.regenerate_content().map_err(err)?;
        let background = background_page
            .render_with_config(&config)
            .map_err(err)?
            .as_image()
            .map_err(err)?
            .to_rgb8();
        let image = if translation.whole_page {
            background
        } else {
            let mut original = source
                .render_with_config(&config)
                .map_err(err)?
                .as_image()
                .map_err(err)?
                .to_rgb8();
            let scanned = translation.scanned || source.text().map_err(err)?.all().trim().is_empty();
            for mask in &translation.masks {
                let x = (mask[0] * original.width() as f32 - 1.)
                    .floor()
                    .clamp(0., original.width() as f32) as u32;
                let y = (mask[1] * original.height() as f32 - 1.)
                    .floor()
                    .clamp(0., original.height() as f32) as u32;
                let right = ((mask[0] + mask[2]) * original.width() as f32 + 1.)
                    .ceil()
                    .clamp(x as f32, original.width() as f32) as u32;
                let bottom = ((mask[1] + mask[3]) * original.height() as f32 + 1.)
                    .ceil()
                    .clamp(y as f32, original.height() as f32) as u32;
                if right > x && bottom > y {
                    if scanned {
                        for row in y..bottom {
                            for col in x..right { original.put_pixel(col,row,image::Rgb([255;3])); }
                        }
                        continue;
                    }
                    let patch = image::imageops::crop_imm(&background, x, y, right - x, bottom - y);
                    image::imageops::replace(&mut original, &patch.to_image(), x as i64, y as i64);
                }
            }
            original
        };
        // 압축한 배경을 넣어 여러 페이지 저장 시 원시 비트맵이 누적되지 않도록 합니다.
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 95)
            .encode_image(&image)
            .map_err(err)?;
        let mut background_object =
            PdfPageImageObject::new_from_jpeg_reader(&output, Cursor::new(jpeg)).map_err(err)?;
        background_object
            .scale(width.value, height.value)
            .map_err(err)?;
        let mut page = output
            .pages_mut()
            .create_page_at_end(PdfPagePaperSize::Custom(width, height))
            .map_err(err)?;
        page.objects_mut()
            .add_image_object(background_object)
            .map_err(err)?;
        for line in &translation.lines {
            if line.text.trim().is_empty() {
                continue;
            }
            let mut text =
                PdfPageTextObject::new(&output, &line.text, font, PdfPoints::new(line.size))
                    .map_err(err)?;
            text.set_fill_color(PdfColor::new(
                line.color[0],
                line.color[1],
                line.color[2],
                255,
            ))
            .map_err(err)?;
            let actual = text.bounds().map_err(err)?.to_rect().width().value;
            if actual > 0. {
                text.scale(line.width / actual, 1.).map_err(err)?;
            }
            text.translate(PdfPoints::new(line.x), height - PdfPoints::new(line.y))
                .map_err(err)?;
            let added = page.objects_mut().add_text_object(text).map_err(err)?;
            if added.as_text_object().unwrap().text() != line.text {
                return Err(format!(
                    "{}페이지의 번역문을 글꼴로 표현하지 못했습니다.",
                    n + 1
                ).into());
            }
        }
        page.regenerate_content().map_err(err)?;
    }
    Ok(output)
}

fn mutate<'a>(pdfium: &'a Pdfium, doc: &mut PdfDocument<'a>, req: Request) -> Result<()> {
    if let Request::Merge { paths, passwords } = req {
        if paths.is_empty() {
            return Err("합칠 파일을 선택하세요.".into());
        }
        for (index, path) in paths.iter().enumerate() {
            let password = passwords.get(index).and_then(|value| value.as_deref());
            let other = open_document(pdfium, path, password)?;
            if !other.permissions().can_assemble_document().map_err(err)? {
                return Err("합칠 문서의 페이지 추출 권한이 없습니다.".into());
            }
            doc.pages_mut().append(&other).map_err(err)?;
        }
        return Ok(());
    }
    match req {
        Request::RotatePage { page, clockwise } => {
            let count = doc.pages().len();
            if page < 0 || page >= count {
                return Err("회전할 페이지를 확인하세요.".into());
            }
            let mut target = doc.pages().get(page).map_err(err)?;
            let next = match (target.rotation().map_err(err)?, clockwise) {
                (PdfPageRenderRotation::None, true) => PdfPageRenderRotation::Degrees90,
                (PdfPageRenderRotation::Degrees90, true) => PdfPageRenderRotation::Degrees180,
                (PdfPageRenderRotation::Degrees180, true) => PdfPageRenderRotation::Degrees270,
                (PdfPageRenderRotation::Degrees270, true) => PdfPageRenderRotation::None,
                (PdfPageRenderRotation::None, false) => PdfPageRenderRotation::Degrees270,
                (PdfPageRenderRotation::Degrees90, false) => PdfPageRenderRotation::None,
                (PdfPageRenderRotation::Degrees180, false) => PdfPageRenderRotation::Degrees90,
                (PdfPageRenderRotation::Degrees270, false) => PdfPageRenderRotation::Degrees180,
            };
            target.set_rotation(next);
            return Ok(());
        }
        Request::MovePage { from, to } => {
            let count = doc.pages().len();
            if from < 0 || from >= count || to < 0 || to >= count {
                return Err("이동할 페이지를 확인하세요.".into());
            }
            if from == to {
                return Ok(());
            }
            let mut temp = pdfium.create_new_pdf().map_err(err)?;
            temp.pages_mut().copy_page_from_document(doc, from, 0).map_err(err)?;
            doc.pages().get(from).map_err(err)?.delete().map_err(err)?;
            doc.pages_mut().copy_page_from_document(&temp, 0, to).map_err(err)?;
            return Ok(());
        }
        Request::DeletePage { page } => {
            let count = doc.pages().len();
            if page < 0 || page >= count {
                return Err("삭제할 페이지를 확인하세요.".into());
            }
            if count <= 1 {
                return Err("마지막 페이지는 삭제할 수 없습니다.".into());
            }
            doc.pages().get(page).map_err(err)?.delete().map_err(err)?;
            return Ok(());
        }
        Request::InsertBlankPage { index } => {
            let count = doc.pages().len();
            if index < 0 || index > count {
                return Err("빈 페이지를 추가할 위치를 확인하세요.".into());
            }
            let neighbor = (index - 1).clamp(0, count - 1);
            let blank = {
                let page = doc.pages().get(neighbor).map_err(err)?;
                PdfPagePaperSize::Custom(page.width(), page.height())
            };
            doc.pages_mut().create_page_at_index(blank, index).map_err(err)?;
            return Ok(());
        }
        _ => {}
    }
    let p = match &req {
        Request::Text { page, .. }
        | Request::Image { page, .. }
        | Request::Transform { page, .. }
        | Request::RotateImage { page, .. }
        | Request::CropImage { page, .. }
        | Request::Delete { page, .. }
        | Request::AddHighlight { page, .. }
        | Request::AddNote { page, .. }
        | Request::EditAnnotation { page, .. }
        | Request::MoveAnnotation { page, .. }
        | Request::DeleteAnnotation { page, .. } => *page,
        _ => return Err("지원하지 않는 편집 명령입니다.".into()),
    };
    let replacement_font = if let Request::Text {
        font_path: Some(path),
        ..
    } = &req
    {
        Some(
            doc.fonts_mut()
                .load_true_type_from_file(path, true)
                .map_err(err)?,
        )
    } else {
        None
    };
    if let Request::DeleteAnnotation { index, .. } = &req {
        // 조회 페이지를 삭제 핸들보다 오래 유지하여 주석 핸들의 수명을 보장합니다.
        let source = doc.pages().get(p).map_err(err)?;
        let annotation = source.annotations().get(*index).map_err(err)?;
        editable_annotation(&annotation)?;
        let mut target = doc.pages().get(p).map_err(err)?;
        target.annotations_mut().delete_annotation(annotation).map_err(err)?;
        return Ok(());
    }
    let mut page = doc.pages().get(p).map_err(err)?;
    match req {
        Request::AddHighlight { boxes, color, .. } => {
            if boxes.is_empty() { return Err("형광펜을 표시할 텍스트를 선택하세요.".into()); }
            let bounds = boxes.into_iter().map(|b| annotation_bounds(&page, b)).collect::<Result<Vec<_>>>()?;
            let union = PdfRect::new_from_values(
                bounds.iter().map(|b| b.bottom().value).fold(f32::INFINITY, f32::min),
                bounds.iter().map(|b| b.left().value).fold(f32::INFINITY, f32::min),
                bounds.iter().map(|b| b.top().value).fold(f32::NEG_INFINITY, f32::max),
                bounds.iter().map(|b| b.right().value).fold(f32::NEG_INFINITY, f32::max));
            let mut annotation = page.annotations_mut().create_highlight_annotation().map_err(err)?;
            annotation.set_bounds(union).map_err(err)?;
            annotation.set_stroke_color(PdfColor::new(color[0],color[1],color[2],100)).map_err(err)?;
            annotation.set_is_printed(true).map_err(err)?;
            for bound in bounds {
                // 텍스트 마크업 QuadPoints는 위쪽 두 점, 아래쪽 두 점의 Z 순서입니다.
                let quad = PdfQuadPoints::new_from_values(bound.left().value,bound.top().value,
                    bound.right().value,bound.top().value,bound.left().value,bound.bottom().value,
                    bound.right().value,bound.bottom().value);
                annotation.attachment_points_mut().create_attachment_point_at_end(quad).map_err(err)?;
            }
        }
        Request::AddNote { x, y, text, .. } => {
            if !x.is_finite() || !y.is_finite() { return Err("메모 위치를 확인하세요.".into()); }
            if text.trim().is_empty() { return Err("메모 내용을 입력하세요.".into()); }
            let width = 20. / page.width().value;
            let height = 20. / page.height().value;
            let bounds = annotation_bounds(&page, [x.clamp(0.,1.-width),y.clamp(0.,1.-height),width,height])?;
            let mut annotation = page.annotations_mut().create_text_annotation(&text).map_err(err)?;
            annotation.set_bounds(bounds).map_err(err)?;
            annotation.set_stroke_color(PdfColor::YELLOW).map_err(err)?;
            annotation.set_is_printed(true).map_err(err)?;
        }
        Request::EditAnnotation { index, text, .. } => {
            // 기존 주석의 외관 스트림과 색상은 유지하고 내용만 변경합니다.
            let mut annotation = page.annotations().get(index).map_err(err)?;
            editable_annotation(&annotation)?;
            annotation.set_contents(&text).map_err(err)?;
        }
        Request::MoveAnnotation { index, x, y, .. } => {
            if !x.is_finite() || !y.is_finite() { return Err("메모 위치를 확인하세요.".into()); }
            let mut annotation = page.annotations().get(index).map_err(err)?;
            if annotation.annotation_type()!=PdfPageAnnotationType::Text { return Err("메모만 이동할 수 있습니다.".into()); }
            let display = annotation_display(&page, annotation.bounds().map_err(err)?)?;
            let bounds = annotation_bounds(&page, [x.clamp(0.,(1.-display[2]).max(0.)), y.clamp(0.,(1.-display[3]).max(0.)), display[2], display[3]])?;
            annotation.set_bounds(bounds).map_err(err)?;
        }

        Request::Text { index, text, .. } => {
            if text.trim().is_empty() {
                return Err("텍스트를 비우려면 개체 삭제를 사용하세요.".into());
            }
            let mut obj = page.objects().get(index).map_err(err)?;
            if let Some(font) = replacement_font {
                if obj.get_clip_path().is_some_and(|clip| !clip.is_empty()) {
                    return Err("클리핑된 텍스트는 원본 글꼴을 유지해 편집하세요.".into());
                }
                let original = obj.as_text_object().ok_or("텍스트 개체가 아닙니다.")?;
                let mut replacement =
                    PdfPageTextObject::new(doc, &text, font, original.unscaled_font_size())
                        .map_err(err)?;
                replacement
                    .set_fill_color(obj.fill_color().map_err(err)?)
                    .map_err(err)?;
                replacement
                    .set_render_mode(original.render_mode())
                    .map_err(err)?;
                replacement.transform_from(&obj).map_err(err)?;
                drop(obj);
                // 개체 순서를 보존해 다른 도형과의 앞뒤 관계가 바뀌지 않도록 합니다.
                let mut tail = Vec::new();
                while page.objects().len() > index + 1 {
                    tail.push(
                        page.objects_mut()
                            .remove_object_at_index(index + 1)
                            .map_err(err)?,
                    );
                }
                page.objects_mut()
                    .remove_object_at_index(index)
                    .map_err(err)?;
                page.objects_mut()
                    .add_text_object(replacement)
                    .map_err(err)?;
                for object in tail {
                    page.objects_mut().add_object(object).map_err(err)?;
                }
            } else {
                obj.as_text_object_mut()
                    .ok_or("텍스트 개체가 아닙니다.")?
                    .set_text(&text)
                    .map_err(err)?;
                drop(obj);
            }
            page.regenerate_content().map_err(err)?;
            let actual = page
                .objects()
                .get(index)
                .map_err(err)?
                .as_text_object()
                .ok_or("텍스트를 확인할 수 없습니다.")?
                .text();
            if actual != text {
                return Err(
                    "원본 글꼴에 입력한 문자가 없거나 매핑이 불완전합니다. 변경을 취소했습니다."
                        .into(),
                );
            }
        }
        Request::Image { index, path, .. } => {
            let image = image::ImageReader::open(path)
                .map_err(err)?
                .with_guessed_format()
                .map_err(err)?
                .decode()
                .map_err(err)?;
            if let Some(index) = index {
                let mut obj = page.objects().get(index).map_err(err)?;
                obj.as_image_object_mut()
                    .ok_or("이미지 개체가 아닙니다.")?
                    .set_image(&image)
                    .map_err(err)?;
            } else {
                let scale = (page.width().value * 0.5 / image.width() as f32)
                    .min(page.height().value * 0.7 / image.height() as f32);
                let width = image.width() as f32 * scale;
                let height = image.height() as f32 * scale;
                page.objects_mut()
                    .create_image_object(
                        PdfPoints::new(36.),
                        PdfPoints::new(36.),
                        &image,
                        Some(PdfPoints::new(width)),
                        Some(PdfPoints::new(height)),
                    )
                    .map_err(err)?;
            }
        }
        Request::Transform {
            index,
            x,
            y,
            width,
            height,
            ..
        } => {
            if ![x, y, width, height].iter().all(|v| v.is_finite()) || width <= 0. || height <= 0. {
                return Err("위치와 크기를 확인하세요.".into());
            }
            let mut obj = page.objects().get(index).map_err(err)?;
            let b = obj.bounds().map_err(err)?.to_rect();
            if b.width().value <= 0. || b.height().value <= 0. {
                return Err("크기가 없는 개체입니다.".into());
            }
            obj.translate(-b.left(), -b.bottom()).map_err(err)?;
            obj.scale(width / b.width().value, height / b.height().value)
                .map_err(err)?;
            obj.translate(PdfPoints::new(x), PdfPoints::new(y))
                .map_err(err)?;
        }
        Request::RotateImage { index, .. } => {
            let mut obj = page.objects().get(index).map_err(err)?;
            let image = obj.as_image_object_mut().ok_or("이미지 개체가 아닙니다.")?;
            let bounds = image.bounds().map_err(err)?.to_rect();
            let pixels = image.get_raw_image().map_err(err)?.rotate90();
            image.set_image(&pixels).map_err(err)?;
            image
                .translate(-bounds.left(), -bounds.bottom())
                .map_err(err)?;
            image
                .scale(
                    bounds.height().value / bounds.width().value,
                    bounds.width().value / bounds.height().value,
                )
                .map_err(err)?;
            image
                .translate(
                    bounds.left() + (bounds.width() - bounds.height()) / 2.,
                    bounds.bottom() + (bounds.height() - bounds.width()) / 2.,
                )
                .map_err(err)?;
        }
        Request::CropImage {
            index,
            left,
            top,
            width,
            height,
            ..
        } => {
            let mut obj = page.objects().get(index).map_err(err)?;
            let image = obj.as_image_object_mut().ok_or("이미지 개체가 아닙니다.")?;
            let pixels = image.get_raw_image().map_err(err)?;
            if width == 0
                || height == 0
                || left as u64 + width as u64 > pixels.width() as u64
                || top as u64 + height as u64 > pixels.height() as u64
            {
                return Err("자르기 범위가 이미지 밖입니다.".into());
            }
            image
                .set_image(&pixels.crop_imm(left, top, width, height))
                .map_err(err)?;
        }
        Request::Delete { index, .. } => {
            page.objects_mut()
                .remove_object_at_index(index)
                .map_err(err)?;
        }
        _ => unreachable!(),
    }
    page.regenerate_content().map_err(err)?;
    Ok(())
}

pub fn library_path(base: &Path) -> PathBuf {
    base.join(if cfg!(target_os = "windows") {
        "pdfium-win/bin"
    } else {
        "pdfium/lib"
    })
    .join(if cfg!(target_os = "windows") {
        "pdfium.dll"
    } else {
        "libpdfium.dylib"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_pdf_returns_a_distinct_error() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("없는 파일.pdf").to_string_lossy().into_owned();
        let error = handle(&pdfium, &mut None, Request::Open { path, password: None }).unwrap_err();
        assert!(error.to_string().contains("없는 파일.pdf"));
        assert_eq!(serde_json::to_value(error).unwrap()["code"], "file_not_found");
    }
    #[test]
    fn refuses_stale_save(){
        let pdfium=test_pdfium();
        let dir=tempfile::tempdir().unwrap();
        let file=dir.path().join("test.pdf");
        fixture(&pdfium,&file,1);
        let path=file.to_string_lossy().into_owned();
        let mut state=None;
        handle(&pdfium,&mut state,Request::Open{path:path.clone(),password:None}).unwrap();
        state.as_mut().unwrap().original=Some([0;32]);
        let old=fs::read(&file).unwrap();
        assert!(handle(&pdfium,&mut state,Request::Save{path}).is_err());
        assert_eq!(fs::read(file).unwrap(),old);
    }
    #[test]
    fn independent_tabs_and_managed_backups(){
        let pdfium=test_pdfium();
        let dir=tempfile::tempdir().unwrap();
        let mut tabs=std::collections::HashMap::new();
        let mut active=None;
        let a=dir.path().join("a.pdf");
        let b=dir.path().join("b.pdf");
        fixture(&pdfium,&a,1);fixture(&pdfium,&b,2);
        let path=a.to_string_lossy().to_string();
        let other=b.to_string_lossy().to_string();
        let mut run=|req|dispatch(&pdfium,&mut active,&mut tabs,req).unwrap();
        run(Request::Open{path:path.clone(),password:None});
        run(Request::InsertBlankPage{index:0});
        assert_eq!(run(Request::Open{path:other.clone(),password:None})["undo"],false);
        assert_eq!(run(Request::SwitchTab{path:path.clone()})["undo"],true);
        assert_eq!(run(Request::Undo)["pages"].as_array().unwrap().len(),1);
        run(Request::CloseTab{path:other});
        for _ in 0..4 {run(Request::SaveManaged{path:path.clone(),keep:2,days:0,mib:0});}
        assert_eq!(fs::read_dir(dir.path()).unwrap().flatten().filter(|e|e.file_name().to_string_lossy().starts_with(&backup_prefix(&a))).count(),2);
        assert!(b.exists());
    }
    #[test]
    fn editing_encrypted_pages_keeps_protection_and_backup() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("edited.pdf");
        fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/encrypted.pdf"), &path).unwrap();
        let original = fs::read(&path).unwrap();
        let path = path.to_string_lossy().to_string();
        let mut session = None;
        for op in [
            Request::Open { path:path.clone(), password: Some("dalpdf-open".into()) },
            Request::InsertBlankPage { index: 1 },
            Request::MovePage { from: 2, to: 0 },
            Request::DeletePage { page: 2 },
            Request::Save { path: path.clone() }
        ] {handle(&pdfium,&mut session,op).unwrap();}
        assert!(pdfium.load_pdf_from_file(&path,None).is_err());
        assert_eq!(pdfium.load_pdf_from_file(&path,Some("dalpdf-open")).unwrap().pages().len(),12);
        let dest = dir.path().join("subset.pdf");
        let result = handle(&pdfium,&mut session,Request::ProtectedSource {
            operation:Box::new(Request::Extract { pages:"1-2".into(),path:dest.to_string_lossy().into_owned() })
        }).unwrap();
        assert!(!dest.exists());
        let data=STANDARD.decode(result.as_str().unwrap()).unwrap();
        assert_eq!(pdfium.load_pdf_from_byte_slice(&data,None).unwrap().pages().len(),2);
        let backup=fs::read_dir(dir.path()).unwrap().flatten().find(|f|f.file_name().to_string_lossy().starts_with("DalPDF-backup-")).unwrap();
        assert_eq!(fs::read(backup.path()).unwrap(),original);
    }
    fn fixture(pdfium: &Pdfium, path: &Path, count: i32) {
        let mut d = pdfium.create_new_pdf().unwrap();
        let font = d.fonts_mut().helvetica();
        for n in 0..count {
            let mut p = d
                .pages_mut()
                .create_page_at_end(PdfPagePaperSize::a4())
                .unwrap();
            p.objects_mut()
                .create_text_object(
                    PdfPoints::new(55.),
                    PdfPoints::new(760.),
                    format!("DalPDF original page {}", n + 1),
                    font,
                    PdfPoints::new(22.),
                )
                .unwrap();
            let image = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
                100,
                60,
                image::Rgb([20, 100, 210]),
            ));
            p.objects_mut()
                .create_image_object(
                    PdfPoints::new(55.),
                    PdfPoints::new(500.),
                    &image,
                    Some(PdfPoints::new(200.)),
                    Some(PdfPoints::new(120.)),
                )
                .unwrap();
        }
        d.save_to_file(path).unwrap();
    }
    #[test]
    #[ignore = "실제 문서는 DALPDF_TEST_PDF로 지정합니다."]
    fn real_document_translation() {
        let path = std::env::var("DALPDF_TEST_PDF").unwrap();
        let pdfium = test_pdfium();
        let mut state = None;
        handle(
            &pdfium,
            &mut state,
            Request::Open {
                path,
                password: None,
            },
        )
        .unwrap();
        if let Ok(output) = std::env::var("DALPDF_ALL_TEXT_FIXTURE") {
            let mut pages = Vec::new();
            for page in 0..state.as_ref().unwrap().doc.pages().len() {
                pages.push(handle(&pdfium, &mut state, Request::PageText { page }).unwrap());
            }
            std::fs::write(output, serde_json::to_vec(&pages).unwrap()).unwrap();
        }
        let page = std::env::var("DALPDF_TEST_PAGE").ok().map(|s| s.parse().unwrap()).unwrap_or(0);
        let result = handle(&pdfium, &mut state, Request::PageText { page }).unwrap();
        if let Ok(output) = std::env::var("DALPDF_TEXT_FIXTURE") {
            std::fs::write(output, serde_json::to_vec(&result).unwrap()).unwrap();
        }
        assert!(!result["chars"].as_array().unwrap().is_empty());
        if let Ok(input) = std::env::var("DALPDF_TRANSLATION_PAGES_FIXTURE") {
            let pages = serde_json::from_slice(&std::fs::read(input).unwrap()).unwrap();
            let output = std::env::var("DALPDF_EXPORT_FIXTURE").unwrap();
            handle(
                &pdfium,
                &mut state,
                Request::SaveTranslation {
                    path: output,
                    font: "gothic".into(),
                    pages,
                },
            )
            .unwrap();
        }
        handle(
            &pdfium,
            &mut state,
            Request::TranslationBackground {
                page,
                width: 600,
            },
        )
        .unwrap();
    }
    fn translation_export_round_trip(pdfium: &Pdfium, session: &Session, dir: &Path) {
        for family in ["gothic", "serif"] {
            let output = dir.join(format!("translated-{family}.pdf"));
            let pages = vec![
                TranslationPage {
                    page: 0,
                    scanned:false,
                    whole_page: true,
                    masks: vec![],
                    lines: vec![TranslationLine {
                        text: "한국어 번역문 · English · 日本語".into(),
                        x: 55.,
                        y: 100.,
                        width: 300.,
                        size: 16.,
                        color: [20, 40, 80],
                    }],
                },
                TranslationPage {
                    page: 1,
                    scanned:false,
                    whole_page: false,
                    masks: vec![[0.09, 0.07, 0.12, 0.04]],
                    lines: vec![TranslationLine {
                        text: "선택 번역".into(),
                        x: 55.,
                        y: 100.,
                        width: 100.,
                        size: 12.,
                        color: [0, 0, 0],
                    }],
                },
            ];
            save_translation(pdfium, session, output.to_str().unwrap(), family, &pages).unwrap();
            let saved = pdfium.load_pdf_from_file(&output, None).unwrap();
            assert_eq!(saved.pages().len(), session.doc.pages().len());
            let first = saved.pages().get(0).unwrap();
            let text = first.text().unwrap().all();
            assert!(text.contains("한국어 번역문"));
            assert!(!text.contains("DalPDF original"));
            assert!(saved
                .pages()
                .get(1)
                .unwrap()
                .text()
                .unwrap()
                .all()
                .contains("선택 번역"));
            assert!(saved
                .pages()
                .get(2)
                .unwrap()
                .text()
                .unwrap()
                .all()
                .contains("DalPDF original page 3"));
            assert!(session
                .doc
                .pages()
                .get(0)
                .unwrap()
                .text()
                .unwrap()
                .all()
                .contains("DalPDF original page 1"));
            assert!(save_translation(pdfium, session, &session.path, family, &pages).is_err());
            assert!(
                save_translation(pdfium, session, output.to_str().unwrap(), "unknown", &pages)
                    .is_err()
            );
            if let Ok(destination) = std::env::var("DALPDF_EXPORT_FIXTURE") {
                std::fs::copy(&output, format!("{destination}-{family}.pdf")).unwrap();
                first
                    .render_with_config(&PdfRenderConfig::new().set_target_width(1000))
                    .unwrap()
                    .as_image()
                    .unwrap()
                    .save(format!("{destination}-{family}.png"))
                    .unwrap();
            }
        }
    }
    fn generated_line_breaks_keep_text_without_requesting_color(pdfium: &Pdfium) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("paragraphs.pdf");
        let mut document = pdfium.create_new_pdf().unwrap();
        let font = document.fonts_mut().helvetica();
        let mut page = document
            .pages_mut()
            .create_page_at_end(PdfPagePaperSize::a4())
            .unwrap();
        for (y, text) in [
            (760., "First sentence. Another sentence."),
            (735., "This is the next line."),
            (670., "A separate paragraph begins here."),
        ] {
            page.objects_mut()
                .create_text_object(
                    PdfPoints::new(55.),
                    PdfPoints::new(y),
                    text,
                    font,
                    PdfPoints::new(16.),
                )
                .unwrap();
        }
        drop(page);
        document.save_to_file(&path).unwrap();
        let mut state = None;
        handle(
            pdfium,
            &mut state,
            Request::Open {
                path: path.to_string_lossy().into(),
                password: None,
            },
        )
        .unwrap();
        let result = handle(pdfium, &mut state, Request::PageText { page: 0 }).unwrap();
        let chars = result["chars"].as_array().unwrap();
        assert!(chars
            .iter()
            .any(|c| c["text"] == "\r" && c["color"].is_null()));
        let text: String = chars.iter().map(|c| c["text"].as_str().unwrap()).collect();
        assert!(text.contains("First sentence.") && text.contains("separate paragraph"));
        if let Ok(destination) = std::env::var("DALPDF_TRANSLATION_FIXTURE") {
            std::fs::copy(path, destination).unwrap();
        }
    }
    #[test]
    fn ranges_reject_invalid_and_preserve_order() {
        assert_eq!(page_range("3,1-2,2", 3).unwrap(), vec![2, 0, 1]);
        for input in ["", "0", "4", "3-1", "1-2-3", "1,", "-1"] {
            assert!(page_range(input, 3).is_err(), "{input}");
        }
    }
    #[test]
    fn encrypted_document_requires_password_and_opens_with_it() {
        let pdfium = test_pdfium();
        // tests/encrypted.pdf는 tests/sample.pdf를 pypdf AES-256으로 암호화한 테스트 문서입니다.
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/encrypted.pdf")
            .to_string_lossy()
            .into_owned();
        let mut state = None;
        assert_eq!(
            handle(&pdfium, &mut state, Request::Open { path: path.clone(), password: None }).unwrap_err(),
            ApiError::PasswordRequired { path: path.clone() }
        );
        assert!(state.is_none());
        assert_eq!(
            handle(&pdfium, &mut state, Request::Open { path: path.clone(), password: Some("wrong".into()) }).unwrap_err(),
            ApiError::PasswordIncorrect { path: path.clone() }
        );
        assert!(state.is_none());

        let opened = handle(&pdfium, &mut state, Request::Open { path, password: Some("dalpdf-open".into()) }).unwrap();
        let page_count = opened["pages"].as_array().unwrap().len();
        assert!(page_count > 0);
        assert_eq!(opened["editable"], true);
        assert_eq!(opened["encrypted"], true);
        assert!(handle(&pdfium, &mut state, Request::Render { page: 0, width: 300 }).is_ok());
        assert!(handle(&pdfium, &mut state, Request::PageText { page: 0 }).is_ok());

        // 암호로 연 문서도 편집·저장·실행 취소가 원본 암호 없이 동작해야 합니다.
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("saved.pdf");
        handle(&pdfium, &mut state, Request::AddNote { page: 0, x: 0.2, y: 0.2, text: "암호 문서 메모".into() }).unwrap();
        handle(&pdfium, &mut state, Request::Save { path: output.to_string_lossy().into() }).unwrap();
        // PDFium은 저장할 때도 암호화를 유지하므로 같은 암호로 다시 열려야 합니다.
        let reopened = pdfium.load_pdf_from_file(&output, Some("dalpdf-open")).unwrap();
        assert_eq!(reopened.pages().len() as usize, page_count);
        assert!(pdfium.load_pdf_from_file(&output, None).is_err());
        let mut saved_state = None;
        assert_eq!(
            handle(&pdfium, &mut saved_state, Request::Open { path: output.to_string_lossy().into(), password: None }).unwrap_err(),
            ApiError::PasswordRequired { path: output.to_string_lossy().into_owned() }
        );
        handle(&pdfium, &mut saved_state, Request::Open { path: output.to_string_lossy().into(), password: Some("dalpdf-open".into()) }).unwrap();
        handle(&pdfium, &mut state, Request::Undo).unwrap();
        handle(&pdfium, &mut state, Request::Redo).unwrap();

        let print_path = dir.path().join("print.pdf");
        handle(&pdfium, &mut state, Request::PrintSnapshot { path: print_path.to_string_lossy().into() }).unwrap();
        assert!(pdfium.load_pdf_from_file(&print_path, Some("dalpdf-open")).is_ok());

        let extracted = dir.path().join("extracted.pdf");
        handle(&pdfium, &mut state, Request::Extract { pages: "1".into(), path: extracted.to_string_lossy().into() }).unwrap();
        assert!(pdfium.load_pdf_from_file(&extracted, None).is_ok());
    }
    #[test]
    fn password_argument_is_ignored_for_unprotected_document() {
        // 인쇄용 사본이 평문인데도 세션 암호를 함께 전달하므로 평문 문서가 열리는지 확인합니다.
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.pdf");
        fixture(&pdfium, &path, 1);
        let document = pdfium.load_pdf_from_file(&path, Some("ignored")).unwrap();
        assert_eq!(document.pages().len(), 1);
    }
    #[test]
    fn encrypted_document_permissions_follow_security_handler_bits() {
        let pdfium = test_pdfium();
        // 인쇄만 허용하고 수정·텍스트 추출·페이지 조립을 막은 AES-256 문서입니다.
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/encrypted-restricted.pdf")
            .to_string_lossy()
            .into_owned();
        let mut state = None;
        let opened = handle(&pdfium, &mut state, Request::Open { path, password: Some("dalpdf-open".into()) }).unwrap();
        assert_eq!(opened["editable"], false);
        assert!(handle(&pdfium, &mut state, Request::Render { page: 0, width: 300 }).is_ok());
        assert_eq!(opened["encrypted"], true);
        assert!(handle(&pdfium, &mut state, Request::PageText { page: 0 }).is_err());
        assert_eq!(
            handle(&pdfium, &mut state, Request::Search { query: "the".into(), start: 0 }).unwrap_err(),
            ApiError::message("문서의 텍스트 추출 권한이 없습니다.")
        );
        assert!(handle(&pdfium, &mut state, Request::AddNote { page: 0, x: 0.2, y: 0.2, text: "메모".into() }).is_err());
        assert!(handle(&pdfium, &mut state, Request::Extract { pages: "1".into(), path: "unused.pdf".into() }).is_err());
    }
    #[test]
    fn encrypted_document_merge_and_compare_request_passwords() {
        let pdfium = test_pdfium();
        let encrypted = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/encrypted.pdf")
            .to_string_lossy()
            .into_owned();
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("base.pdf");
        fixture(&pdfium, &base, 1);
        let mut state = None;
        handle(&pdfium, &mut state, Request::Open { path: base.to_string_lossy().into(), password: None }).unwrap();

        // 암호가 필요한 비교 대상은 파일 경로와 함께 구조화된 오류를 반환합니다.
        let compare = |password: Option<&str>| Request::DocumentText {
            path: Some(encrypted.clone()),
            password: password.map(str::to_string),
            start: 0,
            count: 8,
        };
        assert_eq!(
            handle(&pdfium, &mut state, compare(None)).unwrap_err(),
            ApiError::PasswordRequired { path: encrypted.clone() }
        );
        assert_eq!(
            handle(&pdfium, &mut state, compare(Some("wrong"))).unwrap_err(),
            ApiError::PasswordIncorrect { path: encrypted.clone() }
        );
        let compared = handle(&pdfium, &mut state, compare(Some("dalpdf-open"))).unwrap();
        assert_eq!(compared["total"], 12);
        assert_eq!(state.as_ref().unwrap().doc.pages().len(), 1);

        // 병합도 파일별 암호를 전달하면 암호 문서를 합칠 수 있습니다.
        let merge = |passwords: Vec<Option<String>>| Request::Merge { paths: vec![encrypted.clone()], passwords };
        assert_eq!(
            handle(&pdfium, &mut state, merge(Vec::new())).unwrap_err(),
            ApiError::PasswordRequired { path: encrypted.clone() }
        );
        assert_eq!(
            handle(&pdfium, &mut state, merge(vec![Some("wrong".into())])).unwrap_err(),
            ApiError::PasswordIncorrect { path: encrypted.clone() }
        );
        assert_eq!(state.as_ref().unwrap().doc.pages().len(), 1);
        let merged = handle(&pdfium, &mut state, merge(vec![Some("dalpdf-open".into())])).unwrap();
        assert_eq!(merged["pages"].as_array().unwrap().len(), 13);
        assert_eq!(merged["encrypted"], false);
    }
    fn write_structured_fixture(path: &Path) {
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R /AcroForm 8 0 R >>",
            "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
            "<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << >> /Contents 6 0 R /Annots [7 0 R 9 0 R] >>",
            "<< /Title (Outline One) /Parent 3 0 R /Dest [4 0 R /Fit] >>",
            "<< /Length 0 >>\nstream\n\nendstream",
            "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (value) /Rect [20 20 120 40] /F 4 /P 4 0 R >>",
            "<< /Fields [7 0 R 9 0 R] >>",
            "<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /Rect [20 60 120 80] /F 4 /P 4 0 R /V 10 0 R >>",
            "<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 0 0 0] /Contents <00> >>",
        ];
        let mut pdf = b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec();
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.extend_from_slice(format!("{} 0 obj\n{}\nendobj\n", index + 1, object).as_bytes());
        }
        let xref = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for offset in offsets {
            pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes(),
        );
        std::fs::write(path, pdf).unwrap();
    }
    #[test]
    fn info_reports_document_structure_for_page_rebuild_warning() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("structured.pdf");
        write_structured_fixture(&path);
        let mut state = None;
        let opened = handle(&pdfium, &mut state, Request::Open { path: path.to_string_lossy().into(), password: None }).unwrap();
        assert_eq!(opened["structure"]["bookmarks"], 1);
        assert_eq!(opened["structure"]["forms"], true);
        assert_eq!(opened["structure"]["signatures"], 1);
        let inserted = handle(&pdfium, &mut state, Request::InsertBlankPage { index: 1 }).unwrap();
        assert_eq!(inserted["pages"].as_array().unwrap().len(), 2);
        assert_eq!(inserted["structure"], opened["structure"]);
        let copy=dir.path().join("copy.pdf").to_string_lossy().into_owned();
        assert!(handle(&pdfium,&mut state,Request::Save{path:path.to_string_lossy().into_owned()}).is_err());
        handle(&pdfium,&mut state,Request::Save{path:copy.clone()}).unwrap();
        let reopened=handle(&pdfium,&mut state,Request::Open{path:copy,password:None}).unwrap();
        assert_eq!(reopened["structure"],opened["structure"]);
    }
    #[test]
    fn pages_can_be_rotated_moved_deleted_and_inserted_with_undo() {
        fn text_at<'a>(pdfium: &'a Pdfium, state: &mut Option<Session<'a>>, page: i32) -> String {
            handle(pdfium, state, Request::PageText { page }).unwrap()["chars"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["text"].as_str().unwrap())
                .collect()
        }
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("pages.pdf");
        fixture(&pdfium, &input, 3);
        let mut state = None;
        let opened = handle(&pdfium, &mut state, Request::Open { path: input.to_string_lossy().into(), password: None }).unwrap();
        let original_pages = opened["pages"].clone();
        assert_eq!(original_pages.as_array().unwrap().len(), 3);
        assert!(original_pages[0]["width"].as_f64().unwrap() < original_pages[0]["height"].as_f64().unwrap());

        // 90도 회전하면 화면에 보이는 가로·세로 비율이 바뀝니다.
        let rotated = handle(&pdfium, &mut state, Request::RotatePage { page: 0, clockwise: true }).unwrap();
        assert!((rotated["pages"][0]["width"].as_f64().unwrap() - original_pages[0]["height"].as_f64().unwrap()).abs() < 0.01);
        assert!((rotated["pages"][0]["height"].as_f64().unwrap() - original_pages[0]["width"].as_f64().unwrap()).abs() < 0.01);
        assert!(handle(&pdfium, &mut state, Request::Render { page: 0, width: 300 }).is_ok());

        // 3페이지를 맨 앞으로 옮기면 회전 상태를 유지한 채 순서가 바뀝니다.
        let moved = handle(&pdfium, &mut state, Request::MovePage { from: 2, to: 0 }).unwrap();
        assert_eq!(moved["pages"].as_array().unwrap().len(), 3);
        assert!(text_at(&pdfium, &mut state, 0).contains("page 3"));
        assert!(text_at(&pdfium, &mut state, 1).contains("page 1"));
        assert!(text_at(&pdfium, &mut state, 2).contains("page 2"));
        assert!(moved["pages"][1]["width"].as_f64().unwrap() > moved["pages"][1]["height"].as_f64().unwrap());

        // 빈 페이지를 인접 페이지 크기로 추가하고 첫 페이지를 삭제합니다.
        let inserted = handle(&pdfium, &mut state, Request::InsertBlankPage { index: 1 }).unwrap();
        assert_eq!(inserted["pages"].as_array().unwrap().len(), 4);
        assert_eq!(text_at(&pdfium, &mut state, 1).trim(), "");
        let deleted = handle(&pdfium, &mut state, Request::DeletePage { page: 0 }).unwrap();
        assert_eq!(deleted["pages"].as_array().unwrap().len(), 3);
        assert_eq!(text_at(&pdfium, &mut state, 0).trim(), "");
        assert!(text_at(&pdfium, &mut state, 1).contains("page 1"));
        assert!(text_at(&pdfium, &mut state, 2).contains("page 2"));

        let saved = dir.path().join("rearranged.pdf");
        handle(&pdfium, &mut state, Request::Save { path: saved.to_string_lossy().into() }).unwrap();
        let reopened = pdfium.load_pdf_from_file(&saved, None).unwrap();
        assert_eq!(reopened.pages().len(), 3);

        for _ in 0..4 {
            handle(&pdfium, &mut state, Request::Undo).unwrap();
        }
        let restored = handle(&pdfium, &mut state, Request::Info).unwrap();
        assert_eq!(restored["pages"], original_pages);
        assert!(text_at(&pdfium, &mut state, 0).contains("page 1"));
        assert!(text_at(&pdfium, &mut state, 2).contains("page 3"));
        handle(&pdfium, &mut state, Request::Redo).unwrap();

        let single = dir.path().join("single.pdf");
        fixture(&pdfium, &single, 1);
        let mut one = None;
        handle(&pdfium, &mut one, Request::Open { path: single.to_string_lossy().into(), password: None }).unwrap();
        assert!(handle(&pdfium, &mut one, Request::DeletePage { page: 0 }).is_err());
        assert!(handle(&pdfium, &mut one, Request::MovePage { from: 0, to: 1 }).is_err());
    }
    #[test]
    fn recovery_snapshot_restores_unsaved_edits_and_clears() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.pdf");
        fixture(&pdfium, &source, 2);
        let recovery = dir.path().join("recovery");
        let recovery_text = recovery.to_string_lossy().into_owned();
        let mut state = None;
        handle(
            &pdfium,
            &mut state,
            Request::Open { path: source.to_string_lossy().into(), password: None },
        )
        .unwrap();
        assert_eq!(
            handle(&pdfium, &mut state, Request::RecoveryStatus { dir: recovery_text.clone() }).unwrap(),
            Value::Null
        );
        handle(&pdfium, &mut state, Request::RotatePage { page: 0, clockwise: true }).unwrap();
        handle(&pdfium, &mut state, Request::WriteRecovery { dir: recovery_text.clone() }).unwrap();
        let meta = handle(&pdfium, &mut state, Request::RecoveryStatus { dir: recovery_text.clone() }).unwrap();
        assert_eq!(meta["version"], 1);
        assert_eq!(meta["original_path"].as_str().unwrap(), source.to_string_lossy().as_ref());
        assert_eq!(meta["pages"], 2);
        assert_eq!(meta["encrypted"], false);
        assert!(meta["saved_at"].as_u64().unwrap() > 0);

        // 앱이 비정상 종료되어 엔진 세션이 사라진 뒤에도 복구본을 다시 열 수 있어야 합니다.
        drop(state.take());
        let mut recovered = None;
        let opened = handle(
            &pdfium,
            &mut recovered,
            Request::OpenRecovery { dir: recovery_text.clone(), password: None },
        )
        .unwrap();
        assert_eq!(opened["path"].as_str().unwrap(), source.to_string_lossy().as_ref());
        assert_eq!(opened["pages"].as_array().unwrap().len(), 2);
        assert!(opened["pages"][0]["width"].as_f64().unwrap() > opened["pages"][0]["height"].as_f64().unwrap());
        assert_eq!(opened["structure"]["bookmarks"], 0);

        let saved_path = dir.path().join("saved.pdf");
        let saved = handle(
            &pdfium,
            &mut recovered,
            Request::Save { path: saved_path.to_string_lossy().into() },
        )
        .unwrap();
        assert_eq!(saved["path"].as_str().unwrap(), saved_path.to_string_lossy().as_ref());
        assert_eq!(
            handle(&pdfium, &mut recovered, Request::ClearRecovery { dir: recovery_text.clone() }).unwrap(),
            json!(true)
        );
        assert_eq!(
            handle(&pdfium, &mut recovered, Request::RecoveryStatus { dir: recovery_text.clone() }).unwrap(),
            Value::Null
        );
        assert!(!recovery.join("document.pdf").exists());
        assert!(!recovery.join("meta.json").exists());
        assert!(handle(
            &pdfium,
            &mut recovered,
            Request::OpenRecovery { dir: recovery_text, password: None }
        )
        .is_err());
    }
    #[test]
    fn recovery_preserves_encryption_and_original_password_errors() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/encrypted.pdf")
            .to_string_lossy()
            .into_owned();
        let recovery = dir.path().join("recovery");
        let recovery_text = recovery.to_string_lossy().into_owned();
        let mut state = None;
        handle(
            &pdfium,
            &mut state,
            Request::Open { path: source.clone(), password: Some("dalpdf-open".into()) },
        )
        .unwrap();
        handle(&pdfium, &mut state, Request::RotatePage { page: 0, clockwise: true }).unwrap();
        handle(&pdfium, &mut state, Request::WriteRecovery { dir: recovery_text.clone() }).unwrap();
        let meta = handle(&pdfium, &mut state, Request::RecoveryStatus { dir: recovery_text.clone() }).unwrap();
        assert_eq!(meta["encrypted"], true);
        assert_eq!(meta["pages"], 12);
        assert_eq!(meta["original_path"].as_str().unwrap(), source.as_str());

        // 복구 파일은 원래 암호화를 유지하며 평문 암호를 저장하지 않습니다.
        drop(state.take());
        assert!(pdfium.load_pdf_from_file(&recovery.join("document.pdf"), None).is_err());
        let mut recovered = None;
        assert_eq!(
            handle(
                &pdfium,
                &mut recovered,
                Request::OpenRecovery { dir: recovery_text.clone(), password: None }
            )
            .unwrap_err(),
            ApiError::PasswordRequired { path: source.clone() }
        );
        assert_eq!(
            handle(
                &pdfium,
                &mut recovered,
                Request::OpenRecovery { dir: recovery_text.clone(), password: Some("wrong".into()) }
            )
            .unwrap_err(),
            ApiError::PasswordIncorrect { path: source.clone() }
        );
        let opened = handle(
            &pdfium,
            &mut recovered,
            Request::OpenRecovery { dir: recovery_text.clone(), password: Some("dalpdf-open".into()) },
        )
        .unwrap();
        assert_eq!(opened["encrypted"], true);
        assert_eq!(opened["path"].as_str().unwrap(), source.as_str());
        assert_eq!(opened["pages"].as_array().unwrap().len(), 12);
        assert_eq!(
            handle(&pdfium, &mut recovered, Request::ClearRecovery { dir: recovery_text }).unwrap(),
            json!(true)
        );
    }
    #[test]
    fn recovery_status_ignores_missing_or_corrupt_files() {
        let pdfium = test_pdfium();
        let dir = tempfile::tempdir().unwrap();
        let recovery = dir.path().join("recovery");
        fs::create_dir_all(&recovery).unwrap();
        fs::write(recovery.join("meta.json"), "{").unwrap();
        let recovery_text = recovery.to_string_lossy().into_owned();
        let mut state = None;
        assert_eq!(
            handle(&pdfium, &mut state, Request::RecoveryStatus { dir: recovery_text.clone() }).unwrap(),
            Value::Null
        );
        assert!(handle(
            &pdfium,
            &mut state,
            Request::OpenRecovery { dir: recovery_text.clone(), password: None }
        )
        .is_err());
        fs::remove_file(recovery.join("meta.json")).unwrap();
        assert_eq!(
            handle(&pdfium, &mut state, Request::RecoveryStatus { dir: recovery_text }).unwrap(),
            Value::Null
        );
    }
    #[test]
    fn annotations_save_move_undo_and_rotated_coordinates() {
        let dir = tempfile::tempdir().unwrap();
        let pdfium = test_pdfium();
        for rotation in [PdfPageRenderRotation::None, PdfPageRenderRotation::Degrees90,
            PdfPageRenderRotation::Degrees180, PdfPageRenderRotation::Degrees270] {
            let input = dir.path().join("annotations-source.pdf");
            fixture(&pdfium, &input, 1);
            {
                let document = pdfium.load_pdf_from_file(&input, None).unwrap();
                document.pages().get(0).unwrap().set_rotation(rotation);
                document.save_to_file(&dir.path().join("rotated.pdf")).unwrap();
            }
            let mut state = None;
            handle(&pdfium, &mut state, Request::Open {path:dir.path().join("rotated.pdf").to_string_lossy().into(),password:None}).unwrap();
            let before = handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap();
            let original_objects = handle(&pdfium, &mut state, Request::Objects {page:0}).unwrap();
            let boxes = vec![[0.1,0.2,0.3,0.025],[0.1,0.24,0.2,0.025]];
            handle(&pdfium, &mut state, Request::AddHighlight {page:0,boxes:boxes.clone(),color:[255,220,0]}).unwrap();
            let highlighted = handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap();
            let image = image::load_from_memory(&STANDARD.decode(highlighted.as_str().unwrap().split(',').nth(1).unwrap()).unwrap()).unwrap().to_rgb8();
            assert!(image.pixels().filter(|p| p[0]>150 && p[1]>120 && p[2]<p[0]-20).count()>500);
            handle(&pdfium, &mut state, Request::AddNote {page:0,x:0.6,y:0.4,text:"첫 메모".into()}).unwrap();
            let result = handle(&pdfium, &mut state, Request::Annotations {page:0}).unwrap();
            assert_eq!(result["annotations"][0]["kind"], "highlight");
            assert_eq!(result["annotations"][1]["text"], "첫 메모");
            for (n, expected) in boxes.iter().enumerate() {
                for (axis, value) in expected.iter().enumerate() {
                    assert!((result["annotations"][0]["boxes"][n][axis].as_f64().unwrap()-*value as f64).abs()<0.0003);
                }
            }
            let rendered = handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap();
            assert_ne!(rendered,before);
            handle(&pdfium, &mut state, Request::EditAnnotation {page:0,index:1,text:"수정한 메모".into()}).unwrap();
            assert_eq!(handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap(),rendered);
            let undo_count = state.as_ref().unwrap().undo.len();
            handle(&pdfium, &mut state, Request::MoveAnnotation {page:0,index:1,x:0.3,y:0.7}).unwrap();
            assert_eq!(state.as_ref().unwrap().undo.len(),undo_count+1);
            let moved = handle(&pdfium, &mut state, Request::Annotations {page:0}).unwrap();
            assert_eq!(moved["annotations"][1]["text"],"수정한 메모");
            assert!((moved["annotations"][1]["display"][0].as_f64().unwrap()-0.3).abs()<0.0003);
            assert!((moved["annotations"][1]["display"][1].as_f64().unwrap()-0.7).abs()<0.0003);
            handle(&pdfium, &mut state, Request::Undo).unwrap();
            let undone = handle(&pdfium, &mut state, Request::Annotations {page:0}).unwrap();
            assert!((undone["annotations"][1]["display"][0].as_f64().unwrap()-0.6).abs()<0.0003);
            handle(&pdfium, &mut state, Request::Redo).unwrap();
            let session_before = info(state.as_ref().unwrap()).unwrap();
            let print_path = dir.path().join("print-snapshot.pdf");
            handle(&pdfium, &mut state, Request::PrintSnapshot {path:print_path.to_string_lossy().into()}).unwrap();
            assert_eq!(info(state.as_ref().unwrap()).unwrap(),session_before);
            let printed = pdfium.load_pdf_from_file(&print_path,None).unwrap();
            assert_eq!(printed.pages().get(0).unwrap().annotations().len(),2);
            let source_path = state.as_ref().unwrap().path.clone();
            assert!(handle(&pdfium,&mut state,Request::PrintSnapshot {path:source_path}).is_err());
            let output = dir.path().join("annotations-saved.pdf");
            handle(&pdfium, &mut state, Request::Save {path:output.to_string_lossy().into()}).unwrap();
            handle(&pdfium, &mut state, Request::Open {path:output.to_string_lossy().into(),password:None}).unwrap();
            let reopened = handle(&pdfium, &mut state, Request::Annotations {page:0}).unwrap();
            assert_eq!(reopened,moved);
            assert_eq!(handle(&pdfium, &mut state, Request::Objects {page:0}).unwrap(),original_objects);
            let before_edit = handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap();
            handle(&pdfium, &mut state, Request::EditAnnotation {page:0,index:0,text:"선택한 내용".into()}).unwrap();
            assert_eq!(handle(&pdfium, &mut state, Request::Render {page:0,width:600}).unwrap(),before_edit);
            handle(&pdfium, &mut state, Request::DeleteAnnotation {page:0,index:1}).unwrap();
            let remaining = handle(&pdfium, &mut state, Request::Annotations {page:0}).unwrap();
            assert_eq!(remaining["annotations"].as_array().unwrap().len(),1);
            assert_eq!(remaining["annotations"][0]["text"],"선택한 내용");
            assert!(handle(&pdfium,&mut state,Request::AddHighlight {page:0,boxes:vec![],color:[0,0,0]}).is_err());

        }
    }
    #[test]
    fn original_objects_save_undo_merge_extract_and_render() {
        let pdfium = test_pdfium();
        generated_line_breaks_keep_text_without_requesting_color(&pdfium);
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("input.pdf");
        fixture(&pdfium, &input, 3);
        let mut state = None;
        handle(
            &pdfium,
            &mut state,
            Request::Open {
                path: input.to_string_lossy().into(),
                password: None,
            },
        )
        .unwrap();
        translation_export_round_trip(&pdfium, state.as_ref().unwrap(), dir.path());
        let batch = handle(&pdfium, &mut state, Request::DocumentText { path: None, password: None, start: 1, count: 8 }).unwrap();
        assert_eq!(batch["total"], 3);
        assert_eq!(batch["pages"].as_array().unwrap().len(), 2);
        assert!(batch["pages"][0]["text"].as_str().unwrap().contains("original page 2"));
        let other = dir.path().join("compare.pdf");
        fixture(&pdfium, &other, 2);
        let external = handle(&pdfium, &mut state, Request::DocumentText { path: Some(other.to_string_lossy().into()), password: None, start: 0, count: 8 }).unwrap();
        assert_eq!(external["total"], 2);
        assert_eq!(state.as_ref().unwrap().doc.pages().len(), 3);
        assert_eq!(state.as_ref().unwrap().path, input.to_string_lossy());
        assert!(handle(&pdfium, &mut state, Request::DocumentText { path: None, password: None, start: -1, count: 8 }).is_err());

        let extracted = handle(&pdfium, &mut state, Request::PageText { page: 0 }).unwrap();
        let chars = extracted["chars"].as_array().unwrap();
        let text: String = chars.iter().map(|c| c["text"].as_str().unwrap()).collect();
        assert!(text.contains("DalPDF original page 1"));
        assert!(chars
            .iter()
            .filter(|c| !c["text"].as_str().unwrap().trim().is_empty())
            .all(|c| {
                let bounds = c["box"].as_array().unwrap();
                bounds.iter().all(|v| v.as_f64().unwrap().is_finite())
                    && bounds[2].as_f64().unwrap() > 0.
            }));
        let before = handle(
            &pdfium,
            &mut state,
            Request::Render {
                page: 0,
                width: 600,
            },
        )
        .unwrap();
        let background = handle(
            &pdfium,
            &mut state,
            Request::TranslationBackground {
                page: 0,
                width: 600,
            },
        )
        .unwrap();
        assert_ne!(background, before);
        let unchanged = handle(
            &pdfium,
            &mut state,
            Request::Render {
                page: 0,
                width: 600,
            },
        )
        .unwrap();
        assert_eq!(
            unchanged, before,
            "번역 표시가 원본 렌더링을 바꾸면 안 됩니다."
        );
        let decode = |value: &Value| {
            image::load_from_memory(
                &STANDARD
                    .decode(value.as_str().unwrap().split(',').nth(1).unwrap())
                    .unwrap(),
            )
            .unwrap()
            .to_rgba8()
        };
        let original_image = decode(&before);
        let background_image = decode(&background);
        assert_eq!(original_image.dimensions(), background_image.dimensions());
        for (x, y, pixel) in original_image.enumerate_pixels() {
            if pixel[2] > pixel[0].saturating_add(40) {
                assert_eq!(
                    pixel,
                    background_image.get_pixel(x, y),
                    "그림의 색상을 보존해야 합니다."
                );
            }
        }
        handle(
            &pdfium,
            &mut state,
            Request::Text {
                page: 0,
                index: 0,
                text: "Actual replacement text".into(),
                font_path: None,
            },
        )
        .unwrap();
        let text = state
            .as_ref()
            .unwrap()
            .doc
            .pages()
            .get(0)
            .unwrap()
            .text()
            .unwrap()
            .all();
        assert!(text.contains("Actual replacement text"));
        assert!(!text.contains("original"));
        handle(&pdfium, &mut state, Request::Undo).unwrap();
        assert!(state
            .as_ref()
            .unwrap()
            .doc
            .pages()
            .get(0)
            .unwrap()
            .text()
            .unwrap()
            .all()
            .contains("original"));
        handle(&pdfium, &mut state, Request::Redo).unwrap();
        let replacement = dir.path().join("image.png");
        image::RgbImage::from_pixel(80, 40, image::Rgb([220u8, 30, 10]))
            .save(&replacement)
            .unwrap();
        handle(
            &pdfium,
            &mut state,
            Request::Image {
                page: 0,
                index: Some(1),
                path: replacement.to_string_lossy().into(),
            },
        )
        .unwrap();
        handle(
            &pdfium,
            &mut state,
            Request::Transform {
                page: 0,
                index: 1,
                x: 80.,
                y: 400.,
                width: 160.,
                height: 80.,
            },
        )
        .unwrap();
        handle(
            &pdfium,
            &mut state,
            Request::CropImage {
                page: 0,
                index: 1,
                left: 10,
                top: 5,
                width: 50,
                height: 20,
            },
        )
        .unwrap();
        handle(
            &pdfium,
            &mut state,
            Request::RotateImage { page: 0, index: 1 },
        )
        .unwrap();
        let invalid = handle(
            &pdfium,
            &mut state,
            Request::CropImage {
                page: 0,
                index: 1,
                left: 1000,
                top: 0,
                width: 2,
                height: 2,
            },
        );
        assert!(invalid.is_err());
        let out = dir.path().join("edited.pdf");
        handle(
            &pdfium,
            &mut state,
            Request::Save {
                path: out.to_string_lossy().into(),
            },
        )
        .unwrap();
        let reopened = pdfium.load_pdf_from_file(&out, None).unwrap();
        let p = reopened.pages().get(0).unwrap();
        assert_eq!(p.objects().len(), 2);
        assert!(p.text().unwrap().all().contains("Actual replacement text"));
        assert!(!p.text().unwrap().all().contains("original"));
        let obj = p.objects().get(1).unwrap();
        let img = obj.as_image_object().unwrap().get_raw_image().unwrap();
        assert_eq!((img.width(), img.height()), (20, 50));
        assert_ne!(
            before,
            handle(
                &pdfium,
                &mut state,
                Request::Render {
                    page: 0,
                    width: 600
                }
            )
            .unwrap()
        );
        let split = dir.path().join("split.pdf");
        handle(
            &pdfium,
            &mut state,
            Request::Extract {
                pages: "3,1".into(),
                path: split.to_string_lossy().into(),
            },
        )
        .unwrap();
        let extracted = pdfium.load_pdf_from_file(&split, None).unwrap();
        assert_eq!(extracted.pages().len(), 2);
        assert!(extracted
            .pages()
            .get(0)
            .unwrap()
            .text()
            .unwrap()
            .all()
            .contains("page 3"));
        handle(
            &pdfium,
            &mut state,
            Request::Merge {
                paths: vec![split.to_string_lossy().into()],
                passwords: Vec::new(),
            },
        )
        .unwrap();
        assert_eq!(state.as_ref().unwrap().doc.pages().len(), 5);
        handle(
            &pdfium,
            &mut state,
            Request::Image {
                page: 0,
                index: None,
                path: replacement.to_string_lossy().into(),
            },
        )
        .unwrap();
        assert_eq!(
            state
                .as_ref()
                .unwrap()
                .doc
                .pages()
                .get(0)
                .unwrap()
                .objects()
                .len(),
            3
        );
        handle(&pdfium, &mut state, Request::Delete { page: 0, index: 2 }).unwrap();
        assert_eq!(
            state
                .as_ref()
                .unwrap()
                .doc
                .pages()
                .get(0)
                .unwrap()
                .objects()
                .len(),
            2
        );
        assert!(pdfium
            .load_pdf_from_file(&input, None)
            .unwrap()
            .pages()
            .get(0)
            .unwrap()
            .text()
            .unwrap()
            .all()
            .contains("original"));
        #[cfg(target_os = "macos")]
        {
            handle(
                &pdfium,
                &mut state,
                Request::Text {
                    page: 0,
                    index: 0,
                    text: "달베어 원본 텍스트 편집".into(),
                    font_path: Some("/System/Library/Fonts/Supplemental/Arial Unicode.ttf".into()),
                },
            )
            .unwrap();
            let text = state
                .as_ref()
                .unwrap()
                .doc
                .pages()
                .get(0)
                .unwrap()
                .text()
                .unwrap()
                .all();
            assert!(text.contains("달베어 원본 텍스트 편집"));
            assert!(!text.contains("Actual replacement"));
            assert_eq!(
                state
                    .as_ref()
                    .unwrap()
                    .doc
                    .pages()
                    .get(0)
                    .unwrap()
                    .objects()
                    .len(),
                2
            );
        }
    }
    #[test]
    #[ignore = "대용량 성능 측정은 release 모드에서 별도로 실행합니다."]
    fn large_document_measurement() {
        let pdfium = test_pdfium();
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/large.pdf");
        if !path.exists() {
            let mut d = pdfium.create_new_pdf().unwrap();
            let font = d.fonts_mut().helvetica();
            let mut seed = 7u32;
            for n in 0..120 {
                let mut p = d
                    .pages_mut()
                    .create_page_at_end(PdfPagePaperSize::a4())
                    .unwrap();
                p.objects_mut()
                    .create_text_object(
                        PdfPoints::new(40.),
                        PdfPoints::new(790.),
                        format!("DalPDF large document {}", n + 1),
                        font,
                        PdfPoints::new(18.),
                    )
                    .unwrap();
                let pixels = image::RgbImage::from_fn(1024, 768, |_, _| {
                    let mut rgb = [0u8; 3];
                    for c in &mut rgb {
                        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                        *c = (seed >> 24) as u8;
                    }
                    image::Rgb(rgb)
                });
                p.objects_mut()
                    .create_image_object(
                        PdfPoints::new(40.),
                        PdfPoints::new(250.),
                        &image::DynamicImage::ImageRgb8(pixels),
                        Some(PdfPoints::new(510.)),
                        Some(PdfPoints::new(382.5)),
                    )
                    .unwrap();
            }
            d.save_to_file(&path).unwrap();
        }
        let mut state = None;
        let now = std::time::Instant::now();
        handle(
            &pdfium,
            &mut state,
            Request::Open {
                path: path.to_string_lossy().into(),
                password: None,
            },
        )
        .unwrap();
        let open_ms = now.elapsed().as_secs_f64() * 1000.;
        let now = std::time::Instant::now();
        handle(
            &pdfium,
            &mut state,
            Request::Render {
                page: 0,
                width: 1500,
            },
        )
        .unwrap();
        let first_ms = now.elapsed().as_secs_f64() * 1000.;
        let mut samples = Vec::new();
        for page in [1, 2, 3, 30, 60, 90, 119] {
            let now = std::time::Instant::now();
            handle(&pdfium, &mut state, Request::Render { page, width: 1500 }).unwrap();
            samples.push(now.elapsed().as_secs_f64() * 1000.);
        }
        let report = json!({"bytes":std::fs::metadata(&path).unwrap().len(),"pages":120,"open_ms":open_ms,"first_render_png_ms":first_ms,"sample_render_png_ms":samples});
        println!("{report}");
        std::fs::write(
            std::env::var_os("DALPDF_PERFORMANCE_REPORT").map(std::path::PathBuf::from)
                .unwrap_or_else(||Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/performance.json")),
            serde_json::to_string_pretty(&report).unwrap(),
        )
        .unwrap();
    }
}
