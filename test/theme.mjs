import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
import {ThemeManager,validateTheme} from "../src/theme.js";
const read = p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
assert.ok(!read("src/main.js").includes("__MERGE_GAME__"));
const t=JSON.parse(read("themes/paper-craft/theme.json"));
assert.deepEqual(validateTheme(t),[]);
const manager = new ThemeManager();
manager.themes.push({id:"paid",price:990,locked:true}, {id:"fast",price:0});
const pending = {};
globalThis.fetch = url=>new Promise(resolve=>pending[url.split("/")[1]]=t=>resolve({ok:true,json:async()=>t}));
for (const id of ["paid","absent","../paid"]) assert.equal((await manager.apply(id)).ok,false);
assert.equal(Object.keys(pending).length,0);
for (const invalid of [{palette:{ink:"?"}},{sound:{basePitch:0}},{levels:t.levels.map(l=>({...l,asset:"../bad.png"}))}]) {
  assert.ok(validateTheme({...t,...invalid}).length);
}
const slow=manager.apply(t.id), fast=manager.apply("fast");
pending.fast({...t,id:"fast",palette:{ink:"#000000"}});
assert.equal((await fast).ok,true);
pending[t.id](t);
assert.equal((await slow).reason,"stale");
assert.equal(manager.installedId,"fast");
assert.ok(manager.palette["bg-1"] && !manager.loading);
console.log("theme/debug checks passed");

const manifest=JSON.parse(read("themes/index.json"));
for (const {id,price} of manifest.themes) {
  const theme=JSON.parse(read("themes/"+id+"/theme.json"));
  assert.equal(theme.price,price);
  assert.deepEqual(validateTheme(theme),[]);
}
const demo=new ThemeManager({owns:id=>id==="snow"});
demo.themes=manager.themes=manifest.themes;
assert.equal((await manager.apply("snow")).reason,"locked");
globalThis.fetch=async url=>({ok:true,json:async()=>JSON.parse(read(url))});
assert.ok((await demo.apply("snow")).ok);
assert.ok((await demo.apply("neon")).ok);
assert.ok((await demo.apply("paper-craft")).ok);
console.log("three packs, paid gate and demo receipt checks passed");
