// 페이지 경계가 조금 보여도 화면의 주된 페이지를 현재 페이지로 선택합니다.
export function activePage(offsets: number[], heights: number[], top: number, viewportHeight: number, first: number, last: number): number {
  let active = first;
  let maximum = -1;
  for (let n = first; n <= last; n++) {
    const overlap = Math.max(0, Math.min(top + viewportHeight, offsets[n] + heights[n]) - Math.max(top, offsets[n]));
    if (overlap > maximum) { maximum = overlap; active = n; }
  }
  return active;
}

// 휠의 픽셀·줄·페이지 단위를 맞추고 한 번의 급격한 확대를 제한합니다.
export function wheelZoom(scale: number, delta: number, mode: number, viewportHeight: number): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? viewportHeight : 1);
  return Math.max(0.25, Math.min(3, scale * Math.exp(-Math.max(-100, Math.min(100, pixels)) * 0.002)));
}

// 가로·세로 페이지가 섞여 있어도 너비 맞춤은 각 페이지를 표시 영역에 맞춥니다.
export function documentLayout(pages: {width: number; height: number}[], viewportWidth: number, zoom: number | null) {
  const available = Math.max(1, viewportWidth - 72);
  const offsets: number[] = [], widths: number[] = [], heights: number[] = [];
  let y = 28, maxWidth = 0;
  for (const page of pages) {
    const scale = zoom ?? available / page.width;
    const width = page.width * scale, height = page.height * scale;
    offsets.push(y); widths.push(width); heights.push(height);
    y += height + 18; maxWidth = Math.max(maxWidth, width);
  }
  return {offsets, widths, heights, width: Math.max(viewportWidth, maxWidth + 72), height: y + 12};
}

export function readingLayout(pages:{width:number;height:number}[],viewport:number,zoom:number|null,mode:string,current:number){
 const layout=documentLayout(pages,viewport,zoom);
 const {offsets,widths,heights}=layout;
 const left=pages.map(()=>layout.width/2);
 if(mode==='single'){
  offsets.fill(28);layout.height=heights[current]+56;
 }else if(mode==='spread'){
  let y=28,max=0;
  for(let i=0;i<pages.length;i+=2){
   const a=pages[i],b=pages[i+1];
   const scale=zoom??Math.max(1,viewport-84)/(a.width+(b??a).width);
   widths[i]=a.width*scale;heights[i]=a.height*scale;offsets[i]=y;
   if(b){widths[i+1]=b.width*scale;heights[i+1]=b.height*scale;offsets[i+1]=y}
   max=Math.max(max,widths[i]+12+(widths[i+1]??widths[i]));
   y+=Math.max(heights[i],heights[i+1]??0)+18;
  }
  layout.width=Math.max(viewport,max+72);layout.height=y+12;
  for(let i=0;i<pages.length;i+=2){
   const start=(layout.width-widths[i]-12-(widths[i+1]??widths[i]))/2;
   left[i]=start+widths[i]/2;if(pages[i+1])left[i+1]=start+widths[i]+12+widths[i+1]/2;
  }
 }else if(mode==='horizontal'){
  let x=36;layout.height=0;
  pages.forEach((_,i)=>{left[i]=x+widths[i]/2;offsets[i]=28;x+=widths[i]+18;layout.height=Math.max(layout.height,heights[i]+56)});
  layout.width=x+18;
 }
 return {...layout,left};
}
