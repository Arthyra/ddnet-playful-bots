'use strict';
// Match the mod's exact broadcast strings, including the speaker and
// negation. Compute goal positions from the verified map's public tiles.
// Stock round lengths plus a small allowance for result delivery. Only
// the active objective gets its wider broadcast and execution window.
const LONG_ROUNDS=new Map([
  ['train',8000],['luckydoor',12000],['superjump',12000],['cow',12000],['tilecolors',12000],['bombrain',12000],
  ['blockfight',18000],['passball',22000],['reachendnade1',30000],
  ['reachendnade2',31000],['piggyback',31000],['ninjasurvival',45000],
]);
const microgameBudget=id=>Math.max(18000,LONG_ROUNDS.get(id)??0);

const FINISHER_TILE=189; // teeware-mod TILE_WARIOWARE_WIN (mapitems.h); touching it calls OnWinMicrogame.
// teeware-mod/src/game/server/gamemodes/microgames/dontmove.cpp: the same
// microgame randomly requests either no movement or continuous movement.
const STILL_PHRASES=Object.freeze([
  "Don't move!",
  "Keep still!",
  "Hold your position!",
  "Stand still!",
  "Nobody move!",
  "Let's hold, everybody!",
  "Freeze!",
]);
const MOVING_PHRASES=Object.freeze([
  "Don't stop moving!",
  "Don't keep still!",
  "Keep moving!",
  "Move your body!",
  "Let's move, everybody!",
  "Nobody stay still!",
  "Keep running!",
]);
const STILL=new Set(STILL_PHRASES);
const MOVING=new Set(MOVING_PHRASES);
// The stock mod names four colors using these exact prompts.
const colorNames=[
  ['RED','MARIO','TW GRENADE','CHERRY','HEART'],
  ['GREEN','GRASS','LEAF','CACTUS','FROG'],
  ['BLUE','OCEAN','WATER','SONIC'],
  ['YELLOW','SUN','RUBBER DUCKY','EGG YOLK','BANANA'],
];
function classifyBroadcast(value){
  const text=String(value??'').trim();
  if(STILL.has(text))return {kind:'microgame',microgameId:'dontmove',variant:'hold-still'};
  if(MOVING.has(text))return {kind:'microgame',microgameId:'dontmove',variant:'keep-moving'};
  const simon=/^(Simon|Someone) says: (Jump|Look up|Look down|Don't jump|Don't look up|Don't look down)!$/.exec(text);
  if(simon){
    // MGSimon inverts both the speaker and the negation. "Someone
    // says: Don't look up!" requires looking up continuously.
    const negative=simon[2].startsWith("Don't ");
    const obey=(simon[1]==='Someone')===negative;
    const action=simon[2].replace(/^Don't /,'').toLowerCase().replace(' ','-');
    return {kind:'microgame',microgameId:'simon',variant:obey?action:'ignore'};
  }
  if(text==='Avoid the kamikaze!')return {kind:'microgame',microgameId:'kamikaze',variant:'evade'};
  if(text==='Explode 1 player!'||text==='Explode 2 players!')return {kind:'microgame',microgameId:'kamikaze',variant:'chase'};
  if(text==='Grenade jump!')return {kind:'microgame',microgameId:'grenadejump',variant:null};
  if(text==='Survive the ninja!')return {kind:'microgame',microgameId:'ninjasurvival',variant:null};
  if(text==="Don't get piggybacked!")return {kind:'microgame',microgameId:'piggyback',variant:'run'};
  if(text==='Piggyback the green tees!')return {kind:'microgame',microgameId:'piggyback',variant:'catch'};
  if(text==='Enter a door!')return {kind:'microgame',microgameId:'luckydoor',variant:null};
  if(text==='Avoid the bombs!')return {kind:'microgame',microgameId:'bombrain',variant:null};
  if(text==='Pass the balls to the other team!')return {kind:'microgame',microgameId:'passball',variant:null};
  if(text==='Touch the sky!')return {kind:'microgame',microgameId:'superjump',variant:null};
  if(text==="Don't touch the acid!")return {kind:'microgame',microgameId:'flood',variant:null};
  const room=/^Go to the room with the ([A-Z ]+) color!$/.exec(text);
  if(room){
    const color=colorNames.findIndex(names=>names.includes(room[1]));
    if(color>=0)return {kind:'microgame',microgameId:'tilecolors',variant:'follow-color',tile:185+color};
  }
  const shot=/^Hit the target with your (PISTOL|GRENADES|SHOTGUN|LASER)!$/.exec(text);
  if(shot)return {kind:'microgame',microgameId:'target',variant:shot[1].toLowerCase()};
  if(text==='Find the cow and milk it!')return {kind:'microgame',microgameId:'cow',variant:null};
  if(text==='Avoid the train!')return {kind:'microgame',microgameId:'train',variant:null};
  if(text==='Get on the platform!')return {kind:'microgame',microgameId:'parachute',variant:null};
  if(text==='Get to the end!')return {kind:'microgame',microgameId:'gettoend',variant:null};
  const round=/^Round (\d+)$/.exec(text);
  if(round)return {kind:'round',round:Number(round[1])};
  if(text==='Waiting for players...')return {kind:'waiting'};
  if(text==='You win!'||text==='You failed...')return {kind:'result',won:text==='You win!'};
  if(text==='Speed up!'||text==='Boss time!')return {kind:'transition'};
  return {kind:'unknown'};
}

// Observes a list of win-tile cells and returns the nearest one with enough
// provenance to audit it later. No tile means no endpoint, never a guessed one.
function observeFinishTiles(tiles,{session,self,now,tick,marker=FINISHER_TILE}={}){
  if(!Array.isArray(tiles)||!self||!Number.isFinite(self.position?.x)||!Number.isFinite(self.position?.y))return null;
  let best=null,count=0;
  for(const tile of tiles){
    if(!Number.isInteger(tile?.x)||!Number.isInteger(tile?.y))continue;
    count++;
    const cell={x:tile.x,y:tile.y};
    const x=cell.x*32+16,y=cell.y*32+16;
    const distance=Math.hypot(x-self.position.x,y-self.position.y);
    if(!best||distance<best.distance)best={x,y,cell,distance};
  }
  if(!best)return null;
  return {
    x:best.x,
    y:best.y,
    cell:best.cell,
    tile:marker,
    source:'map-tile:'+marker,
    map:{name:session?.mapName??null,crc:session?.mapCrc??null},
    sessionKey:session?.key??null,
    observedAt:now,
    observedTick:Number.isInteger(tick)?tick:null,
    candidates:count,
    distance:best.distance,
  };
}
// Some modes use several finish cells to identify a door or the floor.
function observeGoal(tiles,context,microgameId){
  const finisher=observeFinishTiles(tiles,context);
  if(finisher&&['reachendnade1','reachendnade2','piggyback'].includes(microgameId))
    finisher.floorY=tiles.reduce((bottom,t)=>Math.max(bottom,t.y*32+16),finisher.y);
  if(finisher&&microgameId==='passball'&&tiles.length===finisher.candidates)
    finisher.midfield=tiles.reduce((sum,t)=>sum+32*t.x+16,0)/tiles.length;
  if(finisher&&microgameId==='tilecolors'){
    // The entrance is the short, outer column of each colored
    // rectangle. Use its middle, away from both solid corners.
    const columns=new Map();
    for(const {x,y} of tiles){
      if(!columns.has(x))columns.set(x,[]);
      columns.get(x).push(y);
    }
    const [col,rows]=[...columns].sort((a,b)=>a[1].length-b[1].length)[0];
    const other=[...columns].find(c=>c[1].length>rows.length);
    if(other)finisher.door={x:32*col+16,y:16*(Math.min(...rows)+Math.max(...rows)+1),dir:Math.sign(other[0]-col)};
  }
  return finisher;
}

module.exports={microgameBudget,observeGoal,classifyBroadcast};
