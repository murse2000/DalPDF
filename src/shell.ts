export function readerBar(icon:(name:string)=>string,tool:(id:string,name:string,label:string,extra?:string)=>string){
 const compact=(id:string,name:string,label:string,extra='')=>tool(id,name,label,'class="icon-only" aria-label="'+label+'" '+extra);
 const toggle=(id:string,name:string,label:string)=>compact(id,name,label,'aria-controls="'+id+'-menu" aria-expanded="false" data-menu');
 return `
 <aside id="sidebar" class="sidebar" aria-label="페이지 목록">
  <div class="rail-label">페이지</div>
  <div id="page-list" aria-label="문서 페이지 관리"></div>
 </aside>
 <main>
 <section id="welcome" aria-label="시작">
  <img src="/dalpdf-icon.png" width="70" height="70" alt="">
  <h1>DalPDF</h1>
  <p>PDF를 하나 또는 여러 개 끌어 놓으세요</p>
  <div class="start-actions">${tool('welcome-open','folder-open','PDF 열기','class="primary"')}${tool('welcome-recent','history','최근 문서')}</div>
  <button id="welcome-update" type="button"></button>
 </section>
 <header id="toolbar" hidden>
  <div class="reader-left">
   ${toggle('file','menu','파일 메뉴')}
   ${compact('sidebar-toggle','panel-left-open','사이드바 펼치기','aria-controls="sidebar" aria-expanded="false"')}
   <div class="document-name"><span id="filename"></span></div>
  </div>
  <div class="reader-center">
   <form id="jump-form" aria-label="페이지 이동">
    <button id="previous-page" type="button" title="이전 페이지" disabled>${icon('chevron-left')}</button>
    <input id="jump" type="number" min="1" value="1" aria-label="이동할 페이지" disabled>
    <span id="count">/ —</span>
    <button id="next-page" type="button" title="다음 페이지" disabled>${icon('chevron-right')}</button>
   </form>
   <div class="zoom">${compact('zoom-out','minus','축소')}<button id="zoom-value" title="100%로 보기">100%</button>${compact('zoom-in','plus','확대')}${compact('fit','scan','너비 맞춤')}</div>
  </div>
  <div class="reader-right">
   ${compact('undo','undo-2','실행 취소','disabled')}${compact('redo','redo-2','다시 실행','disabled')}
   ${toggle('find','search','검색')}
   ${compact('save','save','다른 이름으로 저장','disabled')}
   ${tool('actions','sliders-horizontal','도구','aria-controls="actions-menu" aria-expanded="false" data-menu')}
  </div>
  <div class="reader-menu" id="file-menu" hidden>
   <small id="filemeta"></small>
   ${tool('open','folder-open','PDF 열기')}
   <div class="header-actions"></div>
   ${tool('print','printer','인쇄','disabled')}
<hr><button id="save-all">모두 저장…</button>${tool("commands","command","명령 검색 · Ctrl+K")}
${tool("preferences","settings","환경 설정")}
${tool("focus-mode","maximize","집중 모드 · F11")}
${tool("reopen","history","닫은 탭 복원")}
${tool("close-tab","x","탭 닫기")}<hr><button id="check-update">${icon('refresh-cw')}업데이트 확인</button>
  </div>
  <div class="reader-menu" id="actions-menu" hidden>
   ${tool('read','book-open','문서 읽기')}${tool('edit','mouse-pointer-2','내용 편집','disabled')}
   ${tool('highlight','highlighter','형광펜','aria-pressed="false"')}${tool('add-note','sticky-note','메모','aria-pressed="false"')}
   <hr>${tool('translate-panel','languages','번역')}${tool('assistant-panel','sparkles','문서 도우미')}
   <button id="browse">목차 · 북마크 · 주석</button><button id="parallel">원문 · 번역 나란히</button><button id="area-ai">영역 번역</button><button id="pair">분할 보기</button><button id="paper">읽기 색상 · 여백</button>
   <div id="translation-views" hidden><button id="show-original" aria-pressed="true">원문 보기</button><button id="show-translated" aria-pressed="false">번역문 보기</button></div>
   <hr>${tool('split','scissors','PDF 쪼개기','disabled')}${tool('merge','combine','PDF 합치기','disabled')}${tool('add-blank-page','file-plus-2','빈 페이지 추가','disabled')}
   <hr>${tool('work-tools','layout-grid','문서 도구 · OCR','disabled')}
  </div>
  <div class="reader-menu" id="find-menu" hidden>
   <form id="search-form"><input id="search" placeholder="문서에서 찾기" aria-label="문서에서 찾기"><button type="button" id="prior-hit" title="이전 검색 결과">↑</button><button title="다음 검색 결과">${icon('arrow-down')}</button></form><div id="hit-list"></div>
  </div>
  <span id="mode-label" hidden></span>
 </header>`;
}

export function bindMenus(){
 const controls=document.querySelectorAll<HTMLButtonElement>('[data-menu]');
 const panel=(button:HTMLButtonElement)=>document.getElementById(button.getAttribute('aria-controls')!)!;
 let active:HTMLButtonElement|undefined;
 function close(restore=false){
  if(!active)return;
  panel(active).hidden=true;active.setAttribute('aria-expanded','false');
  if(restore)active.focus();
  active=undefined;
 }
 for(const button of controls){
  button.onclick=()=>{
   const same=active===button;close();if(same)return;
   active=button;button.setAttribute('aria-expanded','true');
   const menu=panel(button);menu.hidden=false;
   menu.querySelector<HTMLElement>('input,button:not(:disabled)')?.focus();
  };
  if(button.id!=='find')panel(button).addEventListener('click',e=>{
   if((e.target as Element).closest('button'))close();
  });
 }
 document.addEventListener('pointerdown',e=>{
  if(active&&!panel(active).contains(e.target as Node)&&!active.contains(e.target as Node))close();
 });
 document.addEventListener('keydown',e=>{
  if(active&&e.key==='Escape'){e.preventDefault();close(true)}
 });
 document.addEventListener('focusin',e=>{
  if(active&&!panel(active).contains(e.target as Node)&&active!==e.target)close();
 });
}
