import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {bounds,keySize,savedSize,sizeKey,within} from '../../src/ui/dimensions.ts'

const desk={width:1300,height:800,stageWidth:1040,stageHeight:720,rail:260,stacked:false,split:false}
const phone={width:360,height:690,stageWidth:360,stageHeight:345,rail:0,stacked:true,split:true}

test('Separadores respeitam direção de arraste e teclas físicas',()=>{
  const horizontal=bounds('comparison',phone)
  const vertical=bounds('comparison',desk)
  assert.equal(keySize('ArrowRight',400,vertical,8),392)
  assert.equal(keySize('ArrowDown',220,horizontal,8),228)
  assert.equal(keySize('ArrowRight',220,horizontal,8),undefined)
  assert.equal(keySize('ArrowUp',80,bounds('editor',phone),8),88)
  const chat=bounds('chat',phone)
  assert.equal(within(300+chat.direction*10,chat),320)
  assert.equal(keySize('Home',300,chat,8),248)
  assert.equal(keySize('End',300,chat,8),336)
  assert.equal(keySize('ArrowDown',300,chat,8),undefined)
  const menu=bounds('rail',{...phone,drawer:true})
  assert.equal(within(400,menu),318)
  assert.equal(within(180,menu),208)
  assert.notEqual(sizeKey('rail','',true,undefined,true),sizeKey('rail','',true))
})

test('Comparação, teclado virtual e janelas pequenas reservam espaço para os controles',()=>{
  const tablet={...desk,width:981,split:true}
  const rail=within(700,bounds('rail',tablet))
  const reference=within(1000,bounds('comparison',{...tablet,rail}))
  assert.ok(tablet.width-rail-reference>=402)
  assert.ok(reference>=272)
  assert.equal(within(400,bounds('editor',{...phone,stageHeight:130})),38)
  assert.ok(within(800,bounds('comparison',{...phone,height:340}))<=122)
  const narrow=bounds('chat',{...phone,stageWidth:228})
  assert.equal(narrow.min,narrow.max)
  assert.ok(narrow.max<228)
})

test('A largura pertence ao perfil, à orientação da comparação e ao visual escolhido',()=>{
  const key=sizeKey('chat','.alice',true,'fluid')
  assert.notEqual(key,sizeKey('chat','.bob',true,'fluid'))
  assert.notEqual(key,sizeKey('chat','.alice',true,690))
  assert.notEqual(key,sizeKey('chat','.alice',false,'fluid'))
  assert.notEqual(sizeKey('comparison','',false),sizeKey('comparison','',true))
  assert.equal(savedSize('450'),450)
  for(const broken of ['NaN','Infinity','-240','240px','0','999999','',null])assert.equal(savedSize(broken),undefined)
})

test('Cada alça é acessível pelo teclado e descreve como restaurar a medida',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {Resize}=await vite.ssrLoadModule('/src/ui/Resize.tsx')
    const names=new Set<string>()
    for(const part of ['rail','chat','editor','comparison']){
      const html=renderToStaticMarkup(createElement(Resize,{part,suffix:'.test'}))
      assert.match(html,/role="separator"/)
      assert.match(html,/tabindex="0"/i)
      assert.match(html,/aria-description="[^"]+Enter/)
      assert.ok(html.includes('data-resize="'+part+'"'))
      const name=html.match(/aria-label="([^"]+)"/)?.[1]
      assert.ok(name)
      names.add(name)
    }
    assert.equal(names.size,4)
  } finally {await vite.close()}
})

test('Alças aparecem por padrão e respeitam preferência explícita por ocultar',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {appearance}=await vite.ssrLoadModule('/src/ui/Personal.tsx')
    assert.equal(appearance(null).handles,true)
    assert.equal(appearance('{"swipes":true}').handles,true)
    assert.equal(appearance('{"handles":"true"}').handles,true)
    assert.equal(appearance('{"handles":false}').handles,false)
    const look=appearance('{"swipes":false,"handles":true}')
    assert.equal(look.swipes,false)
    assert.equal(appearance(JSON.stringify(look)).handles,true)
  } finally {await vite.close()}
})

test('O visual restaura perfis antigos e mantém o padrão só nos campos inválidos',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {appearance,original,motionMode}=await vite.ssrLoadModule('/src/ui/Personal.tsx')
    for(const raw of [null,'null','{','[]','{"width":1281,"size":"24","handles":0}']){
      assert.deepEqual(appearance(raw),original)
    }
    const look=appearance(JSON.stringify({
      title:'',placeholder:'🌙',font:'Georgia',width:480,size:24,radius:0,leading:2.2,gap:65,
      motion:false,tools:true,palette:{accent:'#Aa00FF',rail:'#000',unknown:'#ffffff'}
    }))
    assert.deepEqual(look,{...original,title:'',placeholder:'🌙',font:'Georgia',width:480,fluid:false,
      size:24,radius:0,leading:2.2,motion:false,tools:true,palette:{accent:'#Aa00FF'}})
    assert.equal(appearance('{"width":1280,"fluid":true}').fluid,true)
    assert.equal(appearance('{"width":690,"fluid":false}').fluid,false)
    assert.equal(motionMode(null,look.motion),'off')
    assert.equal(motionMode('invalid',true),'system')
    for(const mode of ['on','off','system'])assert.equal(motionMode(mode,false),mode)
    assert.deepEqual(appearance(JSON.stringify(look)),look)
    assert.notEqual(appearance(null).palette,original.palette)
  } finally {await vite.close()}
})
