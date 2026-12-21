'use strict';
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {inflateSync}=require('node:zlib');
const {observeGoal}=require('../../policy/mode-snapshot.cjs');

// WarioWare's public game and teleporter layers. This is deliberately bound
// to one known map, just like the movement policies (CRC -1594595859).
const MAP_SHA256='8ec6973102f6d98283c984522f107cace05369f83490b748339f86ba8e3733f0';
const WIDTH=500,HEIGHT=350;
const MARKERS={gettoend:189,train:189,parachute:189,passball:180,reachendnade1:178,reachendnade2:179,piggyback:178};

function loadMap(filename){
  const bytes=readFileSync(filename);
  if(createHash('sha256').update(bytes).digest('hex')!==MAP_SHA256)
    throw Error('Companions require the supported WarioWare.map');
  const offsets=36+12*bytes.readUInt32LE(16)+4*bytes.readUInt32LE(20);
  const raw=bytes.length-bytes.readUInt32LE(32);
  function layer(index){
    const begin=i=>raw+bytes.readUInt32LE(offsets+4*i);
    return inflateSync(bytes.subarray(begin(index),begin(index+1)));
  }
  const game=layer(89),tele=layer(97);
  const cells=new Uint8Array(WIDTH*HEIGHT),markers=new Map(),specials=[];
  for(let i=0;i<cells.length;i++){
    const tile=cells[i]=game[i*4];
    const x=i%WIDTH,y=Math.floor(i/WIDTH);
    if(tile>=178&&tile<=189){
      if(!markers.has(tile))markers.set(tile,[]);
      markers.get(tile).push({x,y});
    }
    if(tele[2*i+1]===10)specials.push({x,y,teleType:10,teleNumber:tele[2*i]});
  }
  function region(position){
    const width=49,height=41;
    const x=Math.max(0,Math.min(WIDTH-width,Math.floor(position.x/32)-24));
    const y=Math.max(0,Math.min(HEIGHT-height,Math.floor(position.y/32)-20));
    const game=new Uint8Array(width*height);
    for(let r=0;r<height;r++){
      const offset=(y+r)*WIDTH+x;
      game.set(cells.subarray(offset,offset+width),r*width);
    }
    return {x,y,width,height,game,specials};
  }
  function goal(id,source,context){
    const marker=id==='tilecolors'?source?.tile:MARKERS[id];
    if(!markers.has(marker))return null;
    return observeGoal(markers.get(marker),{...context,marker},id);
  }
  // Short hook lines and grenade trajectories on the supported map.
  function clear(ax,ay,bx,by){
    const n=Math.ceil(Math.hypot(bx-ax,by-ay)/6);
    for(let i=1;i<=n;i++){
      const x=Math.floor((ax+(bx-ax)*i/n)/32),y=Math.floor((ay+(by-ay)*i/n)/32);
      const cell=cells[y*WIDTH+x];
      if(cell===1||cell===3)return false;
    }
    return true;
  }
  return {region,goal,clear};
}

module.exports={loadMap};
