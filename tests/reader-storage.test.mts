import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBObjectStore } from 'fake-indexeddb';
import { START, type BookDocument, type Bookmark } from '../lib/reader-types';
import { closeShelf, listShelf, addBook, readBook, savePosition, rememberPosition, removeBook, addBookmark, createBackup, restoreBackup } from '../lib/local-shelf';
import { encodeBackup, decodeBackup } from '../lib/backup-format';
class MemoryStorage {
 data=new Map<string,string>(); get length(){return this.data.size;} key(i:number){return [...this.data.keys()][i]??null;}
 getItem(key:string){return this.data.get(key)??null;} setItem(key:string,value:string){this.data.set(String(key),String(value));} removeItem(key:string){this.data.delete(key);} clear(){this.data.clear();}
}
Object.defineProperty(globalThis,'localStorage',{value:new MemoryStorage(),configurable:true});
let networkCalls=0;
globalThis.fetch=async()=>{networkCalls++;throw new Error('No network access permitted in local reader tests');};
const ID='a'.repeat(64), SECOND='b'.repeat(64);
const novel:BookDocument={title:'测试小说',words:10,chapters:[{title:'第一章',level:2,words:5,start:0,blocks:[{html:'<p>窗外天亮了。</p>',text:'窗外天亮了。'}]},{title:'第二章',level:2,words:5,start:5,blocks:[{html:'<p>她走出家门。</p>',text:'她走出家门。'}]}]};
const position={chapter:1,block:0,offset:.4,progress:70};
const bookmark:Bookmark={id:'saved-marker',bookId:ID,chapterTitle:'第二章',excerpt:'她走出家门。',created:100,position};
async function reset(){await closeShelf();await new Promise<void>((resolve,reject)=>{const r=indexedDB.deleteDatabase('shiye-reader-local');r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error);});localStorage.clear();}
beforeEach(reset);after(async()=>{assert.equal(networkCalls,0);await closeShelf();});
async function seed(){await addBook(ID,'测试.md','md',novel);await savePosition(ID,position,Date.now());await addBookmark(bookmark);}

test('book content, bookmarks and progress survive closing and reopening the database',async()=>{
 await seed();await closeShelf();const shelf=await listShelf();assert.equal(shelf.books.length,1);assert.deepEqual(shelf.books[0].position,position);assert.deepEqual(shelf.bookmarks[0],bookmark);assert.deepEqual((await readBook(ID)).document,novel);
});
test('re-importing a book preserves progress; stale writes cannot undo newer progress',async()=>{
 await addBook(ID,'测试.md','md',novel);const t=Date.now();await savePosition(ID,position,t);await savePosition(ID,{...START},t-10);
 const again=await addBook(ID,'改名.md','md',novel);assert.equal(again.duplicate,true);assert.deepEqual(again.book.position,position);assert.equal((await listShelf()).books.length,1);
});
test('pending close-page progress is recovered and included in exported backup',async()=>{
 await addBook(ID,'测试.md','md',novel);rememberPosition(ID,position,Date.now());await closeShelf();const backup=await createBackup();assert.deepEqual(backup.books[0].book.position,position);assert.equal(localStorage.length,0);
});
test('complete backup round trip restores text, chapters, progress, bookmarks and preferences',async()=>{
 await seed();localStorage.setItem('shiye-theme','dark');localStorage.setItem('shiye-font','24');
 const raw=JSON.stringify(await createBackup());await reset();const decoded=await decodeBackup(raw);const r=await restoreBackup(decoded);assert.equal(r.added,1);assert.equal(r.marksAdded,1);const shelf=await listShelf();assert.deepEqual(shelf.books[0].position,position);assert.deepEqual(shelf.bookmarks[0],bookmark);assert.deepEqual((await readBook(ID)).document,novel);assert.deepEqual(decoded.preferences,{theme:'dark',fontSize:24});
});
test('merge keeps existing progress and unrelated books, and deduplicates bookmarks',async()=>{
 await seed();const backup=await createBackup();const newer={...position,progress:90,offset:.8};await savePosition(ID,newer,Date.now()+100);await addBook(SECOND,'另一本.md','md',novel);
 const r=await restoreBackup(backup);assert.equal(r.added,0);assert.equal(r.kept,1);assert.equal(r.marksAdded,0);assert.equal((await listShelf()).books.length,2);assert.deepEqual((await readBook(ID)).book.position,newer);
});
test('the explicit prefer-backup option restores backed-up progress',async()=>{
 await seed();const backup=await createBackup();await savePosition(ID,{...position,progress:99},Date.now()+100);const r=await restoreBackup(backup,true);assert.equal(r.updated,1);assert.deepEqual((await readBook(ID)).book.position,position);
});
test('tampered, truncated, unknown-version and malformed backups are rejected without changing the shelf',async()=>{
 await seed();const backup=await createBackup();const original=await listShelf();const altered=structuredClone(backup);altered.books[0].book.title='被篡改';await assert.rejects(()=>decodeBackup(JSON.stringify(altered)),/完整性/);await assert.rejects(()=>decodeBackup('{broken'));
 await assert.rejects(()=>decodeBackup(JSON.stringify({...backup,version:2})),/版本/);await assert.rejects(()=>decodeBackup(JSON.stringify({...backup,books:[{}]})),/格式/);assert.deepEqual(await listShelf(),original);
});
test('dangling bookmarks and out-of-range positions cannot be exported as valid backups',async()=>{
 await seed();const b=await createBackup();await assert.rejects(()=>encodeBackup({...b,bookmarks:[{...bookmark,bookId:SECOND}]}),/对应/);await assert.rejects(()=>encodeBackup({...b,books:[{...b.books[0],book:{...b.books[0].book,position:{...position,block:900}}}]}),/位置/);
});
test('a failed import rolls back both book metadata and document content',async()=>{
 const original=IDBObjectStore.prototype.add;
 IDBObjectStore.prototype.add=function(value:unknown,...args:unknown[]){if(this.name==='documents')throw new DOMException('Full','QuotaExceededError');return original.call(this,value,...args as []);};
 try{await assert.rejects(()=>addBook(ID,'测试.md','md',novel),/空间不足/);}finally{IDBObjectStore.prototype.add=original;}
 assert.equal((await listShelf()).books.length,0);await assert.rejects(()=>readBook(ID),/没有这本书/);
});
test('a failed restore rolls back all new books and bookmarks',async()=>{
 await seed();const backup=await createBackup();await reset();await addBook(SECOND,'已有.md','md',novel);
 const original=IDBObjectStore.prototype.add;
 IDBObjectStore.prototype.add=function(value:unknown,...args:unknown[]){if(this.name==='bookmarks')throw new DOMException('Full','QuotaExceededError');return original.call(this,value,...args as []);};
 try{await assert.rejects(()=>restoreBackup(backup),/空间不足/);}finally{IDBObjectStore.prototype.add=original;}
 const shelf=await listShelf();assert.equal(shelf.books.length,1);assert.equal(shelf.books[0].id,SECOND);assert.equal(shelf.bookmarks.length,0);
});
test('bookmark id collisions are merged without replacing a different bookmark',async()=>{
 await seed();const b=await createBackup();await reset();await addBook(SECOND,'另一本.md','md',novel);await addBookmark({...bookmark,bookId:SECOND});await restoreBackup(b);const marks=(await listShelf()).bookmarks;assert.equal(marks.length,2);assert.equal(new Set(marks.map(m=>m.id)).size,2);
});
test('removing a book clears its text, bookmarks, and pending position journal',async()=>{
 await seed();rememberPosition(ID,position,Date.now());await removeBook(ID);assert.deepEqual(await listShelf(),{books:[],bookmarks:[]});assert.equal(localStorage.length,0);await assert.rejects(()=>readBook(ID));
});
test('incompatible restored positions cannot corrupt an existing local document',async()=>{
 await seed();const backup=await createBackup();await reset();
 const shorter={...novel,words:5,chapters:[novel.chapters[0]]};await addBook(ID,'测试.md','md',shorter);
 const original=await listShelf();await assert.rejects(()=>restoreBackup(backup,true),/不匹配/);assert.deepEqual(await listShelf(),original);
 await assert.rejects(()=>restoreBackup(backup),/不匹配/);assert.deepEqual(await listShelf(),original);
});
test('an invalid pending anchor is discarded without losing the saved reading position',async()=>{
 await seed();rememberPosition(ID,{...position,block:90},Date.now()+100);const b=await createBackup();assert.deepEqual(b.books[0].book.position,position);assert.equal(localStorage.length,0);
});
test('empty shelves produce a valid empty backup',async()=>{const b=await decodeBackup(JSON.stringify(await createBackup()));assert.equal(b.books.length,0);assert.equal((await restoreBackup(b)).added,0);});
