import { createIcons, icons } from 'lucide';

type Document = { pages: { width: number; height: number }[]; editable?: boolean };
export type PageActions = {
 rotate: (page: number, clockwise: boolean) => unknown;
 move: (from: number, to: number) => unknown;
 remove: (page: number) => unknown;
};
const RENDER_WIDTH = 112;
const CACHE_SIZE = 24;

// 페이지 관리 목록을 만들고 현재 페이지 주변과 화면에 보이는 항목만 낮은 해상도로 렌더링합니다.
export class Thumbnails {
 private document: Document | null = null;
 private current = -1;
 private generation = 0;
 private cache = new Map<number, string>();
 private pending = false;
 private timer: ReturnType<typeof setTimeout> | undefined;
 private dragging: number | null = null;
 private items = new Map<number, HTMLElement>();
 constructor(
  private list: HTMLElement,
  private render: (page: number) => Promise<string>,
  private go: (page: number) => void,
  private ready: () => boolean,
  private actions: PageActions,
 ) {
  this.list.addEventListener('scroll', () => this.schedule());
 }
 update(document: Document, current: number) {
  if (this.document !== document) {
   this.document = document;
   this.cache.clear();
   this.current = -1;
   this.dragging = null;
   this.generation++;
   this.build(document);
  }
  if (this.current !== current) {
   this.current = current;
   for (const [page, item] of this.items) {
    if (page === current) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
   }
   const active = this.items.get(current);
   if (active) this.list.scrollTop = Math.max(0, active.offsetTop - (this.list.clientHeight - active.offsetHeight) / 2);
  }
  this.schedule();
 }
 schedule(){if(!this.timer&&!this.pending)this.timer=setTimeout(()=>{this.timer=undefined;void this.draw();},80);}
 private build(document: Document) {
  this.items.clear();
  this.list.replaceChildren();
  const editable = document.editable !== false;
  const last = document.pages.length - 1;
  for (let page = 0; page < document.pages.length; page++) {
   const item = window.document.createElement('div');
   item.className = 'page-item';
   item.dataset.page = String(page);
   item.draggable = editable;
   item.addEventListener('dragstart', event => {
    if (!editable) return;
    this.dragging = page;
    item.classList.add('dragging');
    event.dataTransfer?.setData('text/plain', String(page));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
   });
   item.addEventListener('dragend', () => {
    this.dragging = null;
    item.classList.remove('dragging');
    this.clearDropTargets();
   });
   item.addEventListener('dragover', event => {
    if (!editable || this.dragging === null || this.dragging === page) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.clearDropTargets();
    item.classList.add(this.dragging < page ? 'drop-after' : 'drop-before');
   });
   item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
   item.addEventListener('drop', event => {
    event.preventDefault();
    const from = this.dragging;
    this.dragging = null;
    this.clearDropTargets();
    if (!editable || from === null || from === page) return;
    void this.actions.move(from, page);
   });

   const head = window.document.createElement('div');
   head.className = 'page-item-head';
   const number = window.document.createElement('span');
   number.className = 'page-number';
   number.textContent = String(page + 1);
   const tools = window.document.createElement('div');
   tools.className = 'page-actions';
   const actionButton = (action: string, icon: string, label: string, disabled: boolean, handler: () => void) => {
    const button = window.document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    button.title = label;
    button.setAttribute('aria-label', `${page + 1}페이지 ${label}`);
    button.disabled = !editable || disabled;
    button.innerHTML = `<i data-lucide="${icon}"></i>`;
    button.addEventListener('click', event => { event.stopPropagation(); handler(); });
    return button;
   };
   tools.append(
    actionButton('rotate-left', 'rotate-ccw', '왼쪽으로 회전', false, () => void this.actions.rotate(page, false)),
    actionButton('rotate-right', 'rotate-cw', '오른쪽으로 회전', false, () => void this.actions.rotate(page, true)),
    actionButton('move-up', 'arrow-up', '위로 이동', page === 0, () => void this.actions.move(page, page - 1)),
    actionButton('move-down', 'arrow-down', '아래로 이동', page === last, () => void this.actions.move(page, page + 1)),
    actionButton('delete', 'trash-2', '삭제', last < 0 || document.pages.length <= 1, () => void this.actions.remove(page)),
   );
   head.append(number, tools);
   const thumbnail = window.document.createElement('button');
   thumbnail.type = 'button';
   thumbnail.className = 'page-thumbnail';
   thumbnail.setAttribute('aria-label', `${page + 1}페이지로 이동`);
   thumbnail.onclick = () => this.go(page);
   const image = window.document.createElement('img');
   image.alt = `${page + 1}페이지 미리보기`;
   image.draggable = false;
   image.width = RENDER_WIDTH;
   image.height = Math.round(RENDER_WIDTH * document.pages[page].height / document.pages[page].width);
   const cached = this.cache.get(page);
   if (cached) image.src = cached;
   thumbnail.append(image);
   item.append(head, thumbnail);
   this.list.append(item);
   this.items.set(page, item);
  }
  createIcons({ icons });
 }
 private clearDropTargets() {
  for (const item of this.items.values()) item.classList.remove('drop-before', 'drop-after');
 }
 private visible(page: number, item: HTMLElement) {
  if (!this.list.clientHeight) return false;
  const top = this.list.scrollTop, bottom = top + this.list.clientHeight;
  const itemTop = item.offsetTop, itemBottom = itemTop + item.offsetHeight;
  return itemBottom >= top && itemTop <= bottom;
 }
 private async draw() {
  if (!this.ready() || this.pending || !this.document) return;
  const model = this.document;
  const candidates: { page: number; distance: number }[] = [];
  for (const [page, item] of this.items) {
   if (this.cache.has(page) || item.dataset.failed) continue;
   const distance = Math.abs(page - this.current);
   if (distance <= 2 || this.visible(page, item)) candidates.push({ page, distance });
  }
  if (!candidates.length) return;
  candidates.sort((a, b) => a.distance - b.distance);
  const { page } = candidates[0];
  const generation = this.generation;
  this.pending = true;
  try {
   const data = await this.render(page);
   if (generation !== this.generation || this.document !== model) return;
   this.cache.set(page, data);
   while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
   this.items.get(page)?.querySelector('img')?.setAttribute('src', data);
  } catch {
   if (generation === this.generation) this.items.get(page)?.setAttribute('data-failed', 'true');
  } finally {
   this.pending = false;
   if (this.ready()) this.schedule();
  }
 }
}
