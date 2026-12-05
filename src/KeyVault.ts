/** Encrypted, expiring browser key storage. No plaintext key is written to storage. */
export const REMEMBER_MS=7*24*60*60*1000;
export interface StoredSecret { key:string; expiresAt:number; }
export interface KeyVault {
  available():boolean;
  load():Promise<Map<string,StoredSecret>>;
  save(scope:string,key:string,expiresAt:number,connectionId?:string):Promise<void>;
  remove(scope:string):Promise<void>;
  removeConnection(connectionId?:string,keepScope?:string):Promise<void>;
}
type SecretRecord={scope:string;version:1;iv:Uint8Array;data:ArrayBuffer;expiresAt:number;connectionId?:string};
const DB_NAME='flowtype-secrets',STORE='keys',META='meta',CRYPTO_KEY='aes-gcm';
function request<T>(req:IDBRequest<T>):Promise<T>{return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error ?? new Error('Browser key storage is unavailable.'));});}
function complete(tx:IDBTransaction):Promise<void>{return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error ?? new Error('Browser key storage is unavailable.'));tx.onabort=()=>reject(tx.error ?? new Error('Browser key storage is unavailable.'));});}
function openDatabase():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    if(typeof indexedDB==='undefined'){reject(new Error('Browser key storage is unavailable.'));return;}
    const req=indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'scope'});if(!db.objectStoreNames.contains(META))db.createObjectStore(META);};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error ?? new Error('Browser key storage is unavailable.'));
  });
}
/** AES-GCM with a non-extractable key held by IndexedDB. Records expire and are deleted on load. */
export class EncryptedKeyStore implements KeyVault {
  available():boolean{return typeof indexedDB!=='undefined' && !!globalThis.crypto?.subtle;}
  private async cryptoKey(db:IDBDatabase):Promise<CryptoKey>{
    const existing=await request<CryptoKey|undefined>(db.transaction(META,'readonly').objectStore(META).get(CRYPTO_KEY));
    if(existing)return existing;
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']) as CryptoKey;
    const tx=db.transaction(META,'readwrite');tx.objectStore(META).put(key,CRYPTO_KEY);await complete(tx);return key;
  }
  private async deleteScopes(scopes:string[]):Promise<void>{
    if(!scopes.length)return;const db=await openDatabase();
    try{const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);for(const scope of scopes)store.delete(scope);await complete(tx);}finally{db.close();}
  }
  async load():Promise<Map<string,StoredSecret>>{
    const result=new Map<string,StoredSecret>();if(!this.available())return result;
    const db=await openDatabase();const expired:string[]=[];
    try{
      const records=await request<SecretRecord[]>(db.transaction(STORE,'readonly').objectStore(STORE).getAll());
      if(!records.length)return result;
      const key=await this.cryptoKey(db),now=Date.now();
      for(const record of records){
        if(!record || record.version!==1 || !(record.expiresAt>now)){expired.push(record?.scope??'');continue;}
        try{
          const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(record.iv)},key,new Uint8Array(record.data));
          result.set(record.scope,{key:new TextDecoder().decode(plain),expiresAt:record.expiresAt});
        }catch{/* A corrupt record is ignored; never surface stored key material. */}
      }
    }finally{db.close();}
    await this.deleteScopes(expired.filter(Boolean));
    return result;
  }
  async save(scope:string,key:string,expiresAt:number,connectionId?:string):Promise<void>{
    if(!this.available() || !key)throw new Error('Encrypted browser storage is unavailable. Use HTTPS or localhost, or use a session-only key.');
    const db=await openDatabase();
    try{
      const cryptoKey=await this.cryptoKey(db),iv=crypto.getRandomValues(new Uint8Array(12));
      const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},cryptoKey,new TextEncoder().encode(key));
      const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put({scope,version:1,iv,data,expiresAt,connectionId} satisfies SecretRecord);await complete(tx);
    }finally{db.close();}
  }
  async remove(scope:string):Promise<void>{await this.deleteScopes([scope]);}
  async removeConnection(connectionId?:string,keepScope?:string):Promise<void>{
    if(!this.available())return;const db=await openDatabase();
    try{
      const records=await request<SecretRecord[]>(db.transaction(STORE,'readonly').objectStore(STORE).getAll());
      const remove=records.filter(record=>record.scope!==keepScope && !!connectionId && record.connectionId===connectionId).map(record=>record.scope);
      if(remove.length){const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);for(const scope of remove)store.delete(scope);await complete(tx);}
    }finally{db.close();}
  }
}
