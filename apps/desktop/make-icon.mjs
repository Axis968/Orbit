// Render a tilted orbital ring and its satellite at each native icon size.
import {deflateSync} from 'node:zlib';
import {mkdirSync,writeFileSync} from 'node:fs';
const dir=new URL('./icons/',import.meta.url);
mkdirSync(dir,{recursive:true});
function uint(n){const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b;}
function chunk(name,data){
 const bytes=Buffer.concat([Buffer.from(name),data]);let crc=-1;
 for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return Buffer.concat([uint(data.length),bytes,uint(~crc)]);
}
function png(size){
 const data=Buffer.alloc(size*(size*4+1));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const color=[0,0,0,0];let covered=0;
  for(let j=0;j<4;j++)for(let k=0;k<4;k++){
   const a=2*(x+(j+.5)/4)/size-1,b=2*(y+(k+.5)/4)/size-1;
   if(Math.hypot(Math.max(Math.abs(a)-.70,0),Math.max(Math.abs(b)-.70,0))>.28)continue;
   const u=a*.86-b*.51,v=a*.51+b*.86;
   const ring=Math.abs(Math.hypot(u/.66,v/.36)-1)<.145;
   const satellite=Math.hypot(a-.48,b+.43)<.14;
   const rgb=satellite?[243,250,247]:ring?[138,226,196]:[24,33,39];
   for(let c=0;c<3;c++)color[c]+=rgb[c];covered++;
  }
  const i=y*(size*4+1)+1+x*4;
  for(let c=0;c<3;c++)data[i+c]=Math.round(color[c]/(covered||1));
  data[i+3]=Math.round(255*covered/16);
 }
 const header=Buffer.concat([uint(size),uint(size),Buffer.from([8,6,0,0,0])]);
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}
const sizes=[16,32,48,128,256],images=sizes.map(png);
writeFileSync(new URL('icon.png',dir),images.at(-1));
const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
let offset=header.length;
sizes.forEach((s,i)=>{const j=6+16*i;header[j]=header[j+1]=s%256;header.writeUInt16LE(1,j+4);header.writeUInt16LE(32,j+6);header.writeUInt32LE(images[i].length,j+8);header.writeUInt32LE(offset,j+12);offset+=images[i].length;});
writeFileSync(new URL('icon.ico',dir),Buffer.concat([header,...images]));
