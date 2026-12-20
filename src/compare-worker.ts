import {comparePages,type TextPage} from './assistant-core';
import {errorMessage} from './errors';
self.onmessage=(e:MessageEvent<{before:TextPage[];after:TextPage[]}>)=>{
 try{self.postMessage({changes:comparePages(e.data.before,e.data.after)});}
 catch(error){self.postMessage({error:errorMessage(error)});}
};
