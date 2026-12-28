// From the project root with JAVA_HOME (JDK 21) and Chrome, no account or Android device.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {chromium} from 'playwright-core'

const source=readFileSync('app/android/Main.java','utf8')

test('Android accepts the exported media and source formats, rejects malformed data and keeps mixed picks open',()=>{
  const start=source.indexOf('static final class Export')
  const end=source.indexOf('private static WebView running;')
  assert.ok(start>=0 && end>start)
  const dir=mkdtempSync(join(tmpdir(),'lume-documents-'))
  try {
    const file=join(dir,'Check.java')
    writeFileSync(file,`
import java.util.*;
class Check {
    ${source.slice(start,end)}
    static void reject(String data) {
        try { new Export(data); throw new AssertionError("Unexpected export"); }
        catch(IllegalArgumentException expected) {}
    }
    public static void main(String[] args) {
        for(String ext:"js ts tsx jsx rs cpp java py go sql css lua c cs txt".split(" ")) {
            Export file=new Export(ext+",YQ==");
            assert file.ext.equals(ext) && file.mime.equals("text/plain") && file.bytes[0]==97;
        }
        Export audio=new Export("mp3,SUQz");
        assert audio.mime.equals("audio/mpeg") && Arrays.equals(audio.bytes,new byte[]{73,68,51});
        assert new Export("json,W10=").mime.equals("application/json");
        assert new Export("png,AA==").mime.equals("image/png");
        reject("json,%5B%5D");
        reject("apk,AA==");
        reject("txt");
        String limit="A".repeat(32*1024*1024);
        assert new Export("webp,"+limit).bytes.length==24*1024*1024;
        reject("mp3,"+limit+"AAAA");
        assert Arrays.equals(mediaTypes(new String[]{"image/png, image/jpeg","IMAGE/PNG"}),new String[]{"image/png","image/jpeg"});
        assert Arrays.equals(mediaTypes(new String[]{"audio/*"}),new String[]{"audio/*"});
        assert mediaTypes(new String[]{"image/png",".ts"}).length==0;
        assert mediaTypes(new String[]{}).length==0;
    }
}
`)
    execFileSync(join(process.env.JAVA_HOME,'bin','java'),['-ea',file],{stdio:'inherit'})
  } finally {
    rmSync(dir,{recursive:true,force:true,maxRetries:3})
  }
})

test('Android Back dismisses the active modal, then a visible mobile panel, then yields to the system',async t=>{
  const back=source.match(/onBackPressed\(\).*?evaluateJavascript\("""(.*?)"""/s)?.[1]
  assert.ok(back)
  const browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:810}})
  await page.setContent(`
    <div class="desk-body" data-open="true"><div class="desk-pages">
      <button class="desk-back" onclick="this.closest('.desk-body').dataset.open='false'">Voltar</button>
    </div></div>
    <dialog><button>Cancelar</button></dialog><dialog><button>Cancelar</button></dialog>`)
  await page.addStyleTag({path:'src/studio/space.css'})
  await page.evaluate(()=>{
    for(const dialog of document.querySelectorAll('dialog')){
      dialog.addEventListener('cancel',()=>dialog.close())
      dialog.showModal()
    }
  })
  assert.equal(await page.evaluate(back),true)
  assert.equal(await page.locator('dialog').last().isVisible(),false)
  assert.equal(await page.locator('dialog').first().isVisible(),true)
  assert.equal(await page.evaluate(back),true)
  assert.equal(await page.locator('.desk-back').isVisible(),true)
  assert.equal(await page.evaluate(back),true)
  assert.equal(await page.locator('.desk-back').isVisible(),false)
  assert.equal(await page.evaluate(back),false)
  await page.setViewportSize({width:1280,height:840})
  await page.evaluate(()=>document.querySelector('.desk-body').dataset.open='true')
  assert.equal(await page.evaluate(back),false)
})
