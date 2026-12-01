'use strict';
// Minimal QR Code encoder (ISO/IEC 18004): byte mode, error correction level M,
// versions 1-40. No dependencies, so it works offline and under the page's CSP.
// Structure follows the well-known reference algorithm (finder/timing/alignment
// patterns, Reed-Solomon over GF(256), interleaving, 8 masks scored by penalty).
const QR=(()=>{
  // Level M tables, indexed by version (index 0 unused).
  const ECC_PER_BLOCK=[-1,10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28];
  const NUM_BLOCKS=[-1,1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49];
  const FORMAT_BITS_M=0;
  const rawModules=v=>{let r=(16*v+128)*v+64;if(v>=2){const n=Math.floor(v/7)+2;r-=(25*n-10)*n-55;if(v>=7)r-=36;}return r;};
  const dataCodewords=v=>Math.floor(rawModules(v)/8)-ECC_PER_BLOCK[v]*NUM_BLOCKS[v];
  const gfMul=(x,y)=>{let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11D);z^=((y>>>i)&1)*x;}return z&0xFF;};
  function rsDivisor(degree){
    const r=new Array(degree).fill(0);r[degree-1]=1;let root=1;
    for(let i=0;i<degree;i++){for(let j=0;j<r.length;j++){r[j]=gfMul(r[j],root);if(j+1<r.length)r[j]^=r[j+1];}root=gfMul(root,2);}
    return r;
  }
  function rsRemainder(data,div){
    const r=new Array(div.length).fill(0);
    for(const b of data){const f=b^r.shift();r.push(0);div.forEach((c,i)=>{r[i]^=gfMul(c,f);});}
    return r;
  }
  function encode(text){
    const bytes=Array.from(new TextEncoder().encode(text));
    let v=1;
    for(;v<=40;v++){const bits=4+(v<10?8:16)+bytes.length*8;if(bits<=dataCodewords(v)*8)break;}
    if(v>40)throw new Error('Text too long for a QR code');
    // Data bit stream: mode, length, bytes, terminator, padding.
    const bb=[];const put=(val,len)=>{for(let i=len-1;i>=0;i--)bb.push((val>>>i)&1);};
    put(4,4);put(bytes.length,v<10?8:16);bytes.forEach(b=>put(b,8));
    const cap=dataCodewords(v)*8;
    put(0,Math.min(4,cap-bb.length));put(0,(8-bb.length%8)%8);
    for(let pad=0xEC;bb.length<cap;pad^=0xEC^0x11)put(pad,8);
    const data=[];for(let i=0;i<bb.length;i+=8){let b=0;for(let j=0;j<8;j++)b=(b<<1)|bb[i+j];data.push(b);}
    // Split into blocks, add error correction, interleave.
    const nb=NUM_BLOCKS[v],eccLen=ECC_PER_BLOCK[v],raw=Math.floor(rawModules(v)/8);
    const numShort=nb-raw%nb,shortLen=Math.floor(raw/nb),div=rsDivisor(eccLen),blocks=[];
    for(let i=0,k=0;i<nb;i++){
      const dat=data.slice(k,k+shortLen-eccLen+(i<numShort?0:1));k+=dat.length;
      const ecc=rsRemainder(dat,div);if(i<numShort)dat.push(0);blocks.push(dat.concat(ecc));
    }
    const all=[];
    for(let i=0;i<blocks[0].length;i++)blocks.forEach((b,j)=>{if(i!==shortLen-eccLen||j>=numShort)all.push(b[i]);});
    // Module grid.
    const size=v*4+17;
    const mod=Array.from({length:size},()=>new Array(size).fill(false));
    const fn=Array.from({length:size},()=>new Array(size).fill(false));
    const set=(x,y,d)=>{mod[y][x]=d;fn[y][x]=true;};
    for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
    const finder=(cx,cy)=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy)),x=cx+dx,y=cy+dy;if(x>=0&&x<size&&y>=0&&y<size)set(x,y,d!==2&&d!==4);}};
    finder(3,3);finder(size-4,3);finder(3,size-4);
    const align=[];
    if(v>1){const n=Math.floor(v/7)+2,step=v===32?26:Math.ceil((v*4+4)/(n*2-2))*2;align.push(6);for(let p=size-7;align.length<n;p-=step)align.splice(1,0,p);}
    align.forEach((ay,i)=>align.forEach((ax,j)=>{
      if((i===0&&j===0)||(i===0&&j===align.length-1)||(i===align.length-1&&j===0))return;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(ax+dx,ay+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
    }));
    const drawFormat=mask=>{
      const d=FORMAT_BITS_M<<3|mask;let r=d;for(let i=0;i<10;i++)r=(r<<1)^((r>>>9)*0x537);
      const bits=(d<<10|r)^0x5412,bit=i=>((bits>>>i)&1)!==0;
      for(let i=0;i<=5;i++)set(8,i,bit(i));
      set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));
      for(let i=9;i<15;i++)set(14-i,8,bit(i));
      for(let i=0;i<8;i++)set(size-1-i,8,bit(i));
      for(let i=8;i<15;i++)set(8,size-15+i,bit(i));
      set(8,size-8,true);
    };
    drawFormat(0);
    if(v>=7){
      let r=v;for(let i=0;i<12;i++)r=(r<<1)^((r>>>11)*0x1F25);
      const bits=v<<12|r;
      for(let i=0;i<18;i++){const b=((bits>>>i)&1)!==0,a=size-11+i%3,c=Math.floor(i/3);set(a,c,b);set(c,a,b);}
    }
    // Place codewords in the zigzag order.
    let i=0;
    for(let right=size-1;right>=1;right-=2){
      if(right===6)right=5;
      for(let vert=0;vert<size;vert++)for(let j=0;j<2;j++){
        const x=right-j,up=((right+1)&2)===0,y=up?size-1-vert:vert;
        if(!fn[y][x]&&i<all.length*8){mod[y][x]=((all[i>>>3]>>>(7-(i&7)))&1)!==0;i++;}
      }
    }
    const masks=[(x,y)=>(x+y)%2===0,(x,y)=>y%2===0,(x,y)=>x%3===0,(x,y)=>(x+y)%3===0,
      (x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,(x,y)=>x*y%2+x*y%3===0,
      (x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0];
    const applyMask=m=>{for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!fn[y][x]&&masks[m](x,y))mod[y][x]=!mod[y][x];};
    const penalty=()=>{
      let p=0,dark=0;
      for(let a=0;a<2;a++)for(let r=0;r<size;r++){let run=1;for(let c=1;c<=size;c++){
        const cur=c<size?(a?mod[c][r]:mod[r][c]):null,prev=a?mod[c-1][r]:mod[r][c-1];
        if(c<size&&cur===prev)run++;else{if(run>=5)p+=run-2;run=1;}}}
      for(let y=0;y<size-1;y++)for(let x=0;x<size-1;x++){const c=mod[y][x];if(c===mod[y][x+1]&&c===mod[y+1][x]&&c===mod[y+1][x+1])p+=3;}
      // Finder-like 1:1:3:1:1 runs (rule 3), checked in rows and columns.
      const pat=[true,false,true,true,true,false,true];
      for(let a=0;a<2;a++)for(let r=0;r<size;r++)for(let c=0;c+7<=size;c++){
        let hit=true;for(let k=0;k<7;k++){if((a?mod[c+k][r]:mod[r][c+k])!==pat[k]){hit=false;break;}}
        if(hit){const lightBefore=c>=4&&[1,2,3,4].every(k=>!(a?mod[c-k][r]:mod[r][c-k])),lightAfter=c+11<=size&&[0,1,2,3].every(k=>!(a?mod[c+7+k][r]:mod[r][c+7+k]));if(lightBefore||lightAfter)p+=40;}
      }
      mod.forEach(row=>row.forEach(d=>{if(d)dark++;}));
      const total=size*size;p+=(Math.ceil(Math.abs(dark*20-total*10)/total)-1)*10;
      return p;
    };
    let best=0,bestP=Infinity;
    for(let m=0;m<8;m++){applyMask(m);drawFormat(m);const p=penalty();if(p<bestP){bestP=p;best=m;}applyMask(m);}
    applyMask(best);drawFormat(best);
    return {size,modules:mod,version:v};
  }
  // SVG with a 4-module quiet zone; one path keeps it light and crisp at any size.
  function svg(text,label){
    const {size,modules}=encode(text),q=4,n=size+q*2;let d='';
    modules.forEach((row,y)=>row.forEach((on,x)=>{if(on)d+='M'+(x+q)+' '+(y+q)+'h1v1h-1z';}));
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+n+' '+n+'" shape-rendering="crispEdges" role="img" aria-label="'+label+'">'+
      '<rect width="'+n+'" height="'+n+'" fill="#fff"/><path d="'+d+'" fill="#000"/></svg>';
  }
  return {encode,svg};
})();
if(typeof module!=='undefined')module.exports=QR;
