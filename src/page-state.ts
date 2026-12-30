// Page identities survive reordering. Detached entries follow the engine's undo depth.
export class PageState {
 private ids:number[]=[];
 private next=0;
 private past:number[][]=[];
 private future:number[][]=[];
 private stored=new Map<object,Map<number,unknown>>();
 change(request:Record<string,unknown>,before:number,after:number,maps:(Map<number,unknown>|Set<number>)[]){
  const op=request.op;
  if(!this.ids.length)this.ids=Array.from({length:before},()=>++this.next);
  const old=this.ids;
  if(op==='undo'||op==='redo'){
   const back=op==='undo';
   (back?this.future:this.past).push(old);
   this.ids=(back?this.past:this.future).pop()??[];
  }else{
   this.past.push(old);if(this.past.length>20)this.past.shift();this.future=[];
   const ids=this.ids=old.slice();
   if(op==='insert_blank_page')ids.splice(Number(request.index),0,++this.next);
   else if(op==='delete_page')ids.splice(Number(request.page),1);
   else if(op==='move_page')ids.splice(Number(request.to),0,...ids.splice(Number(request.from),1));
   else if(!String(op).includes('annotation')&&!['add_note','add_highlight','merge'].includes(String(op))&&typeof request.page==='number')ids[request.page]=++this.next;
  }
  while(this.ids.length<after)this.ids.push(++this.next);
  const indices=new Map(this.ids.map((id,i)=>[id,i]));
  const alive=new Set([...this.past,...this.future].flat());
  for(const map of maps){
   const store=this.stored.get(map)??new Map<number,unknown>();
   this.stored.set(map,store);
   for(const [i,value] of map.entries())store.set(old[i],value);
   map.clear();
   for(const [id,value] of store){
    const i=indices.get(id);
    if(i!==undefined){
     if(map instanceof Set)map.add(i);else map.set(i,value);
     store.delete(id);
    }else if(!alive.has(id))store.delete(id);
   }
  }
 }
}
