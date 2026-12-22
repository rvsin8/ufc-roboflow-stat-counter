// Timelines live separately from large source blobs. Media retention requires opt-in.
function transaction(id,mode,apply){
 return new Promise((resolve,reject)=>{
   const request=indexedDB.open('fightcut-media',1)
   request.onupgradeneeded=()=>request.result.createObjectStore('sources')
   request.onerror=()=>reject(request.error)
   request.onsuccess=()=>{
     const db=request.result
     try{
       const tx=db.transaction('sources',mode)
       const result=apply(tx.objectStore('sources'),id)
       tx.onabort=()=>{db.close();reject(tx.error||Error('Browser storage unavailable.'))}
       tx.oncomplete=()=>{db.close();resolve(result.result)}
     }catch(e){db.close();reject(e)}
   }
 })
}
export const recallMedia=id=>transaction(id,'readonly',(store,k)=>store.get(k))
export const cacheMedia=(id,value)=>transaction(id,'readwrite',(store,k)=>store.put(value,k))
export const forgetMedia=id=>transaction(id,'readwrite',(store,k)=>store.delete(k))
