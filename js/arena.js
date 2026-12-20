/* 社會英雄傳說 競技場第一期（廟埕合作討伐）
 * 基底：教師測試版線上版（2026-12-16 下載）。沿用主線登入/存檔/題庫/裝備資料。
 * 房主權威裁決；Firebase 路徑 lingyi_607/arena/（與主線存檔分開）。
 */
(function () {
'use strict';
var ARENA_VERSION = 'phase1-v3-2026-12-16';
/* v3 規則（Hung 核准）：死亡 10 秒復活、Boss 約 24 題擊敗、亂答連續加重懲罰 */
var RESPAWN_MS = 10000, REVIVE_HP_RATIO = 0.5, REVIVE_INVULN_MS = 2000;
var BOSS_PROGRESS_NEEDED = 24, BOSS_REF_DMG = 110, BOSS_GAIN_MIN = 0.7, BOSS_GAIN_MAX = 1.4;
var ANSWER_LOCK_MS = 5000;
var RTDB_ARENA = 'lingyi_607/arena';
var TILE = 48, COLS = 15, ROWS = 13;
var TICK_MS = 50, STATE_SYNC_MS = 200;
var PLAYER_SPEED = 4.6, PLAYER_BOOST_SPEED = 6.2, PLAYER_RADIUS = 0.27;
var BOSS_SPAWN_SEC = 60, MATCH_SEC_DEFAULT = 240;
var CRIT_MS = 6500, FAST_MS = 12500; // 與主線 engine 相同
var BOSS_PROJ_DMG = 24, BOSS_CONTACT_DMG = 20;
var ARENA_CAPE_ID = 'eq_cape_arena_cape';

/* ---------- 16-bit 競技場刺激配樂與音效引擎 ---------- */
var ArenaAudio = {
  ctx: null,
  bgmEnabled: true,
  sfxEnabled: true,
  bgmTimer: null,
  bgmStep: 0,
  bgmMode: 'normal', // 'normal' | 'boss'
  unlock: function () {
    if (typeof window === 'undefined') return null;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) {
      try { this.ctx = new AC(); } catch (_e) { return null; }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      try { this.ctx.resume(); } catch (_e) {}
    }
    return this.ctx;
  },
  tone: function (freq, dur, type, vol, slideTo, delay) {
    if (!this.sfxEnabled && !delay) return;
    var ctx = this.unlock();
    if (!ctx || !freq) return;
    var t0 = ctx.currentTime + (delay || 0);
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    gain.gain.setValueAtTime(Math.max(0.0001, vol || 0.08), t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  },
  bgmNote: function (freq, dur, type, vol) {
    if (!this.bgmEnabled) return;
    var ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !freq) return;
    var t0 = ctx.currentTime;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(vol || 0.04, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  },
  startBgm: function (mode) {
    var nextMode = mode || 'normal';
    if (this.bgmTimer && this.bgmMode === nextMode) return;
    this.stopBgm();
    this.bgmMode = nextMode;
    if (!this.bgmEnabled || typeof window === 'undefined') return;
    this.unlock();
    var self = this;
    // Phase 1: 150 BPM 熱血動感；Phase 2 Boss: 168 BPM 緊張刺激小調
    var normalLead = [330,0,392,440,523,0,494,440, 392,0,440,523,587,0,523,494, 440,0,523,587,659,0,587,523, 494,440,392,440,330,0,392,0];
    var normalBass = [165,165,220,165, 196,196,247,196, 175,175,220,175, 196,247,165,196];
    var bossLead   = [330,330,494,0,440,392,370,0, 330,392,494,523,494,440,392,370, 294,294,440,0,392,370,330,0, 494,523,587,659,587,523,494,440];
    var bossBass   = [110,220,110,220, 123,247,123,247, 98,196,98,196, 147,294,131,262];
    var stepMs = nextMode === 'boss' ? 140 : 175;
    this.bgmStep = 0;
    this.bgmTimer = setInterval(function () {
      if (!self.bgmEnabled) return;
      var lead = self.bgmMode === 'boss' ? bossLead : normalLead;
      var bass = self.bgmMode === 'boss' ? bossBass : normalBass;
      var fL = lead[self.bgmStep % lead.length];
      var fB = bass[self.bgmStep % bass.length];
      if (fL) self.bgmNote(fL, stepMs * 0.00085, 'square', self.bgmMode === 'boss' ? 0.036 : 0.03);
      if (fB) self.bgmNote(fB, stepMs * 0.0009, 'triangle', 0.05);
      if (self.bgmMode === 'boss' && self.bgmStep % 2 === 1) self.bgmNote(980, 0.025, 'sawtooth', 0.012);
      self.bgmStep += 1;
    }, stepMs);
  },
  setBgmMode: function (mode) {
    if (this.bgmMode !== mode && this.bgmEnabled) this.startBgm(mode);
    else this.bgmMode = mode;
  },
  stopBgm: function () {
    if (this.bgmTimer) { clearInterval(this.bgmTimer); this.bgmTimer = null; }
  },
  playSlash: function () { this.tone(520, 0.09, 'sawtooth', 0.07, 190); },
  playCrate: function () { this.tone(240, 0.11, 'square', 0.08, 95); },
  playPickup: function () { this.tone(660, 0.08, 'sine', 0.08); this.tone(880, 0.12, 'sine', 0.08, 0, 0.07); },
  playPotion: function () { this.tone(523, 0.09, 'triangle', 0.09); this.tone(659, 0.1, 'triangle', 0.09, 0, 0.08); this.tone(784, 0.14, 'triangle', 0.09, 0, 0.16); },
  playCorrect: function () { this.tone(587, 0.09, 'square', 0.07); this.tone(880, 0.16, 'square', 0.08, 0, 0.08); },
  playWrong: function () { this.tone(220, 0.14, 'sawtooth', 0.09, 130); },
  playHurt: function () { this.tone(170, 0.15, 'sawtooth', 0.1, 75); },
  playBossSpawn: function () {
    this.tone(147, 0.2, 'sawtooth', 0.1);
    this.tone(196, 0.2, 'sawtooth', 0.1, 0, 0.18);
    this.tone(294, 0.35, 'square', 0.1, 0, 0.36);
  },
  playWin: function () {
    [523,659,784,1047].forEach(function (f, i) { ArenaAudio.tone(f, 0.18, 'square', 0.08, 0, i * 0.11); });
  },
  playLose: function () {
    [330,294,262,196].forEach(function (f, i) { ArenaAudio.tone(f, 0.22, 'sawtooth', 0.08, 0, i * 0.15); });
  }
};

/* ---------- 地圖：廟埕競技場 15x13 ---------- */
/* # 石牆  C 木箱  g 草地  . 地面  S 出生點  * 知識水晶  B Boss廣場 */
var MAP_ROWS = [
  '###############',
  '#S.C...C...C.S#',
  '#.#.#.#.#.#.#.#',
  '#C.g.C.g.C.g.C#',
  '#.#.#.#.#.#.#.#',
  '#..C.BBBBB.C..#',
  '#.#.#*BBBB#.#.#',
  '#..C.BBBBB.C..#',
  '#.#.#.#.#.#.#.#',
  '#C.g.C.g.C.g.C#',
  '#.#.#.#.#.#.#.#',
  '#S..C..*..C..S#',
  '###############'
];
function tileAt(x, y) {
  var ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= COLS || iy >= ROWS) return '#';
  return MAP_ROWS[iy].charAt(ix);
}
var SPAWNS = [{x:1,y:1},{x:13,y:1},{x:1,y:11},{x:13,y:11}];
var CRYSTALS = [{x:5,y:6},{x:7,y:11}];
var BOSS_HOME = {x:7,y:6};

/* ---------- 工具 ---------- */
function $(id){ return document.getElementById(id); }
function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }
function dist2(a,b){ var dx=a.x-b.x, dy=a.y-b.y; return dx*dx+dy*dy; }
function nowMs(){ return Date.now(); }
function shuffle(arr){ var a=arr.slice(); for(var i=a.length-1;i>0;i--){ var j=Math.floor(Math.random()*(i+1)); var t=a[i];a[i]=a[j];a[j]=t;} return a; }
function content(){ return window.U3_CONTENT || {EQUIPMENT:[],MONSTERS:[],BOSSES:[],HEROES:[]}; }
function equipDef(id){ var l=content().EQUIPMENT||[]; for(var i=0;i<l.length;i++) if(l[i].id===id) return l[i]; return null; }
function monsterDef(id){ var l=content().MONSTERS||[]; for(var i=0;i<l.length;i++) if(l[i].id===id) return l[i]; return null; }
function bossDef(id){ var l=content().BOSSES||[]; for(var i=0;i<l.length;i++) if(l[i].id===id) return l[i]; return null; }
function correctOptionText(q){ if(!q||typeof window.u3HashAnswer!=='function') return ''; for(var i=0;i<q.options.length;i++){ if(window.u3HashAnswer(q.id,q.options[i])===q.answerHash) return q.options[i]; } return ''; }
function isCorrectAnswer(q, text){ return typeof window.u3HashAnswer==='function' && window.u3HashAnswer(q.id,text)===q.answerHash; }

/* ---------- 角色數值（與主線 engine 公式一致） ---------- */
function buildProfileFromSlot(slot, classCode, seatNo, slotId) {
  var st = (slot.heroBuild && slot.heroBuild.stats) || {};
  var p = slot.progress || {};
  var eq = p.equipped || {};
  var eqAtk = 0, eqHp = 0, skills = [];
  Object.keys(eq).forEach(function (s) {
    var d = eq[s] ? equipDef(eq[s]) : null;
    if (d) { eqAtk += Number(d.atkBonus||0); eqHp += Number(d.hpBonus||0); if (d.skillKey) skills.push(d.skillKey); }
  });
  var level = Math.max(1, Number(p.level||1));
  var pAtk = Number(st.pAtk||5), pHp = Number(st.pHp||5);
  var maxHp = Math.max(80, Math.round((50 + pHp*10 + (level-1)*10 + eqHp)/10)*10);
  var baseAtk = 15 + pAtk*2 + (level-1)*3 + eqAtk;
  var heroName = slot.heroBuild.heroId;
  (content().HEROES||[]).forEach(function(h){ if(h.id===slot.heroBuild.heroId) heroName=h.name; });
  return {
    pid: classCode + '_' + seatNo + '_' + slotId,
    classCode: classCode, seatNo: seatNo, slotId: slotId,
    name: heroName + '（' + seatNo + '號）',
    heroId: slot.heroBuild.heroId, level: level,
    maxHp: maxHp, baseAtk: baseAtk, equipped: eq, skills: skills,
    weaponId: eq.weapon || null,
    policeSet: eq.head==='eq_head_police_cap' && eq.cape==='eq_cape_police_uniform' && eq.weapon==='eq_wpn_police_baton'
  };
}
function weaponShape(profile) {
  var w = profile.weaponId, sk = profile.skills || [];
  if (w==='eq_wpn_earth_god_staff' || sk.indexOf('aoe_earth_pulse')>=0) return {shape:'ring', range:1, extra:0, label:'金翠神光波'};
  if (w==='eq_wpn_order_scale_staff' || sk.indexOf('line_order_beam')>=0) return {shape:'ray', range:2, extra:0, label:'秩序光束'};
  if (w==='eq_wpn_police_baton' || sk.indexOf('baton_stun')>=0) return {shape:'ring', range:1, extra:4, slow:2500, label:'秩序警棍'};
  if (w==='eq_wpn_black_dragon_sword' || sk.indexOf('range_dragon_flame')>=0) return {shape:'ray', range:2, extra:0, label:'黑龍炎'};
  return {shape:'front', range:1, extra:0, label:'揮劍'};
}
function attackTiles(profile, x, y, dir) {
  var ws = weaponShape(profile), out = [];
  var d = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[dir] || [0,1];
  if (ws.shape==='ring') {
    [[0,0],[1,0],[-1,0],[0,1],[0,-1]].forEach(function(o){ out.push({x:x+o[0],y:y+o[1]}); });
  } else if (ws.shape==='ray') {
    for (var i=1;i<=ws.range;i++){ var tx=x+d[0]*i, ty=y+d[1]*i; out.push({x:tx,y:ty}); if (tileAt(tx,ty)==='#') break; }
  } else { out.push({x:x+d[0],y:y+d[1]}); }
  return out;
}
/* 連續答錯加重：連續第1次 x1、第2次 x1.5、第3次以上 x2 並鎖定答題 5 秒。
 * 警察套裝「答錯減傷」先套用於基準值，再乘連續倍率。 */
function streakMul(streak) { return streak >= 3 ? 2 : (streak === 2 ? 1.5 : 1); }
function wrongBaseFor(kind) { return kind === 'boss' ? 30 : (kind === 'monster' ? 28 : (kind === 'shield' ? 15 : 10)); }
function wrongDamageFor(profile, kind, streak) {
  var base = wrongBaseFor(kind);
  if (profile.policeSet) base = Math.max((kind === 'boss' || kind === 'monster') ? 10 : 5, base - 10);
  return Math.round(base * streakMul(streak || 1));
}
function wrongAnswerDamage(profile, isBoss, streak) {
  return wrongDamageFor(profile, isBoss ? 'boss' : 'monster', streak || 1);
}
function contactDamage(profile, atk) {
  var dmg = Math.max(8, Math.round(Number(atk||20) * 0.6));
  if ((profile.skills||[]).indexOf('patrol_guard')>=0 || profile.equipped.cape==='eq_cape_police_uniform') dmg = Math.round(dmg*0.7);
  if (profile.policeSet) dmg = Math.round(dmg*0.8);
  return dmg;
}
function speedMul(elapsedMs, profile) {
  var bonus = 0;
  if ((profile.skills||[]).indexOf('extend_quick_ms')>=0) bonus += 1500;
  if ((profile.skills||[]).indexOf('range_star_wave')>=0) bonus += 1000;
  if (elapsedMs <= CRIT_MS + bonus) return 2.2;
  if (elapsedMs <= FAST_MS + bonus) return 1.4;
  return 1.2;
}
/* 決鬥結算（企劃書第三章）：回傳傷害與反擊 */
function settleDuel(atkProfile, defProfile, atkCorrect, defCorrect, elapsedMs) {
  var full = Math.round(atkProfile.baseAtk * speedMul(elapsedMs||99999, atkProfile));
  if (atkCorrect && !defCorrect) return {dmgToDef: full, dmgToAtk: 0, note:'完整傷害'};
  if (atkCorrect && defCorrect) return {dmgToDef: Math.round(full/2), dmgToAtk: 0, note:'防守成功，半傷'};
  if (!atkCorrect && defCorrect) return {dmgToDef: 0, dmgToAtk: Math.round(defProfile.baseAtk*0.6), note:'被反擊'};
  return {dmgToDef: 0, dmgToAtk: 0, note:'雙方未命中'};
}
function handicapBonus(level, avgLevel, enabled, pct) {
  if (!enabled || level >= avgLevel) return {hpMul:1, dmgMul:1};
  var m = 1 + (pct||20)/100;
  return {hpMul:m, dmgMul:m};
}

/* ---------- 題庫 ---------- */
var SCOPE_ZONES = {
  u3: ['zone_1_energy','zone_2_biotech','zone_3_media','zone_4_ai_sec','zone_5_future'],
  u41: ['zone_4_1_customs'], u42: ['zone_4_2_law'], mix: null
};
var SCOPE_LABEL = {u3:'第三單元', u41:'4-1 風俗與信仰', u42:'4-2 道德與法律', mix:'全部題目（混合）'};
function questionPool(scope) {
  var qs = window.U3_QUESTIONS || [];
  var zones = SCOPE_ZONES[scope];
  if (!zones) return qs.slice();
  return qs.filter(function(q){ return zones.indexOf(q.zoneId)>=0; });
}
/* 抽題：洗牌牌堆循環——同一局內抽完一輪前不重複；洗牌後避免與上一題相同 */
function makeDeck(scope){ return shuffle(questionPool(scope)); }
function drawQuestion(sim) {
  if (!sim.qDeck || !sim.qDeck.length) return null;
  if (sim.qPos >= sim.qDeck.length) {
    sim.qDeck = shuffle(sim.qDeck);
    if (sim.qDeck.length > 1 && sim.qDeck[0].id === sim.qLastId) { var t=sim.qDeck[0]; sim.qDeck[0]=sim.qDeck[1]; sim.qDeck[1]=t; }
    sim.qPos = 0;
  }
  var q = sim.qDeck[sim.qPos++];
  sim.qLastId = q.id;
  return q;
}
function pickQuestion(scope, usedIds) { /* 相容舊介面（測試用） */
  var pool = questionPool(scope).filter(function(q){ return !usedIds[q.id]; });
  if (!pool.length) pool = questionPool(scope);
  if (!pool.length) return null;
  var q = pool[Math.floor(Math.random()*pool.length)];
  usedIds[q.id] = 1;
  return q;
}
/* ---------- Boss 隨機池：主線出現過的全部 Boss（讀線上資料，不硬編清單） ---------- */
function bossPool(){ return (content().BOSSES||[]).slice(); }
function pickRandomBossId(){
  var pool = bossPool();
  if (!pool.length) return 'boss_dark_tudigong';
  return pool[Math.floor(Math.random()*pool.length)].id;
}
function zoneLabel(zid) {
  var map = {zone_1_energy:'能源',zone_2_biotech:'生技',zone_3_media:'媒體',zone_4_ai_sec:'資安',zone_5_future:'未來',zone_4_1_customs:'風俗與信仰',zone_4_2_law:'道德與法律'};
  return map[zid] || zid;
}

/* ---------- 房主模擬（權威裁決） ---------- */
function createSim(settings, profiles) {
  var avgLv = profiles.reduce(function(s,p){return s+p.level;},0)/Math.max(1,profiles.length);
  var sim = {
    phase: 'countdown', t: 0, now: 0, settings: settings,
    timeLeft: settings.matchSec || MATCH_SEC_DEFAULT,
    crates: {}, drops: [], monsters: [], projectiles: [],
    boss: null, bossSpawned: false, shieldBreaks: 0, shieldNeeded: 2, teamBossCorrect: 0,
    usedQ: {}, qDeck: makeDeck(settings.scope), qPos: 0, qLastId: null,
    bossDefId: settings.bossId || pickRandomBossId(),
    battles: {}, nextMonId: 1, nextBattleId: 1, nextDropId: 1,
    crystals: CRYSTALS.map(function(c,i){ return {id:i,x:c.x,y:c.y,readyAt:0}; }),
    players: {}, result: null, log: []
  };
  for (var y=0;y<ROWS;y++) for (var x=0;x<COLS;x++) if (tileAt(x,y)==='C') sim.crates[x+','+y]=1;
  profiles.forEach(function (p, i) {
    var hb = handicapBonus(p.level, avgLv, settings.handicap, settings.handicapPct);
    sim.players[p.pid] = {
      pid:p.pid, idx:i, profile:p, x:SPAWNS[i].x, y:SPAWNS[i].y, dir:'down',
      hp: Math.round(p.maxHp*hb.hpMul), maxHp: Math.round(p.maxHp*hb.hpMul),
      dmgMul: hb.dmgMul, state:'alive', deadAt:0, respawnAt:0, deaths:0, potions:2,
      wrongStreak:0, wrongStreakMax:0, answerLockUntil:0,
      moveCd:0, atkCd:0, invulnUntil:0, revealUntil:0, buffUntil:0, buffAtkMul:1,
      shieldUntil:0, speedUntil:0, battleCdUntil:0, ai: !!p.ai, aiNext:0,
      contrib:{dmg:0,correct:0,answered:0,crates:0,kills:0,coins:0},
      wrongQ: []
    };
  });
  spawnMonsters(sim, 4);
  return sim;
}
function alivePlayers(sim){ return Object.keys(sim.players).map(function(k){return sim.players[k];}).filter(function(p){return p.state==='alive';}); }
function leaderPlayer(sim){
  var best=null,bs=-1;
  Object.keys(sim.players).forEach(function(k){ var p=sim.players[k]; if(p.state!=='alive')return; var s=p.contrib.dmg+p.contrib.correct*20; if(s>bs){bs=s;best=p;} });
  return best;
}
function lowestHpPlayer(sim){
  var best=null;
  Object.keys(sim.players).forEach(function(k){ var p=sim.players[k]; if(p.state!=='alive')return; if(!best||p.hp<best.hp)best=p; });
  return best;
}
function passable(sim, x, y, forBoss) {
  var ix = Math.round(x), iy = Math.round(y);
  var t = tileAt(ix, iy);
  if (t==='#') return false;
  if (sim.crates[ix+','+iy]) return false;
  if (forBoss && (ix<5||ix>9||iy<4||iy>8)) return false;
  return true;
}
function occupiedByMonster(sim,x,y){ for(var i=0;i<sim.monsters.length;i++){ if(sim.monsters[i].x===x&&sim.monsters[i].y===y) return sim.monsters[i]; } return null; }
function spawnMonsters(sim, n) {
  var defs = [monsterDef('mon_litter_imp'), monsterDef('mon_incense_smog')].filter(Boolean);
  if (!defs.length) return;
  var spots = [{x:7,y:2},{x:3,y:6},{x:11,y:6},{x:7,y:10},{x:4,y:3},{x:10,y:9}];
  for (var i=0;i<n;i++) {
    var d = defs[i%defs.length], s = spots[(sim.nextMonId+i)%spots.length];
    sim.monsters.push({id:sim.nextMonId++, defId:d.id, name:d.name, x:s.x, y:s.y, hp:d.hp, maxHp:d.hp, atk:d.atk, moveCd:0, slowUntil:0});
  }
}
function spawnBoss(sim) {
  var d = bossDef(sim.bossDefId) || bossDef('boss_dark_tudigong') || {id:'boss_dark_tudigong', hp:720, atk:36, name:'暗黑土地公'};
  /* 競技場專用進度制：團隊累計答對約 24 題擊敗（破盾 2 題計入）。
   * 每題進度 = clamp(該題傷害/110, 0.7, 1.4)，裝備越強進度越快；主線 Boss 數值不動。 */
  sim.boss = {defId:d.id, name:d.name, x:BOSS_HOME.x, y:BOSS_HOME.y, atk:d.atk, shielded:true, moveCd:0, fireCd:4000,
    progress:0, progressNeeded:BOSS_PROGRESS_NEEDED, hp:BOSS_PROGRESS_NEEDED*100, maxHp:BOSS_PROGRESS_NEEDED*100};
  sim.bossSpawned = true;
  sim.log.push('👑 '+d.name+'登場！先答對 2 題打破護盾，團隊答對約 24 題擊敗它！');
  ArenaAudio.playBossSpawn();
  ArenaAudio.setBgmMode('boss');
}
function startBattle(sim, player, kind, target) {
  if (sim.battles[player.pid] || player.state!=='alive') return;
  if (sim.now < player.answerLockUntil) return; /* 連續答錯鎖定期間不能觸發答題戰 */
  var q = drawQuestion(sim);
  if (!q) return;
  var b = {
    id: sim.nextBattleId++, pid: player.pid, kind: kind,
    targetId: target ? (target.id||target.defId) : null,
    qid: q.id, stem: q.stem, options: shuffle(q.options), zoneId: q.zoneId,
    startedAt: sim.now, deadline: sim.now+30000, answered:false
  };
  sim.battles[player.pid] = b;
  player.revealUntil = sim.now+30000;
}
function damagePlayer(sim, p, dmg, source) {
  if (p.state!=='alive' || sim.now<p.invulnUntil) return;
  if (sim.battles[p.pid] && source!=='battle') return; /* 🛡️ 答題思索結界：答題期間免疫地圖火球與擦撞 */
  if (sim.now<p.shieldUntil && source!=='battle') { p.shieldUntil=0; sim.log.push('🛡️ '+p.profile.name+' 的護盾擋下攻擊'); return; }
  p.hp = Math.max(0, p.hp - dmg);
  p.invulnUntil = sim.now+1200;
  if (App.me && p.pid === App.me.pid && source !== 'battle') ArenaAudio.playHurt();
  if (p.hp<=0) { p.state='dead'; p.deadAt=sim.now; p.respawnAt=sim.now+RESPAWN_MS; p.deaths++; delete sim.battles[p.pid]; sim.log.push('💫 '+p.profile.name+' 倒下了！10 秒後在出生點復活'); }
}
function damageMonster(sim, player, mon, dmg) {
  mon.hp -= dmg; player.contrib.dmg += dmg;
  if (mon.hp<=0) {
    sim.monsters = sim.monsters.filter(function(m){return m!==mon;});
    player.contrib.kills++; player.contrib.coins += 15;
    sim.log.push('⚔️ '+player.profile.name+' 擊敗 '+mon.name);
    maybeDrop(sim, mon.x, mon.y, true);
    setTimeout(function(){},0);
  }
}
function maybeDrop(sim, x, y, fromMonster) {
  var r = Math.random();
  var kind = r<0.30?'heal':(r<0.50?'shield':(r<0.70?'speed':'coin'));
  var dx=Math.round(x), dy=Math.round(y);
  if (kind==='heal'||kind==='shield') {
    var low = lowestHpPlayer(sim);
    if (low) { var lx=Math.round(low.x), ly=Math.round(low.y); var spots=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]; for(var i=0;i<spots.length;i++){ var nx=lx+spots[i][0], ny=ly+spots[i][1]; if(passable(sim,nx,ny)){dx=nx;dy=ny;break;} } }
  }
  sim.drops.push({id:sim.nextDropId++, kind:kind, x:dx, y:dy});
}
function resolveBattle(sim, player, b, answerText, elapsedMs) {
  var q = (window.U3_QUESTIONS||[]).filter(function(x){return x.id===b.qid;})[0];
  var correct = q ? isCorrectAnswer(q, answerText) : false;
  player.contrib.answered++;
  /* 連續答錯計數：答對重置；連續第 3 次答錯起鎖定答題 5 秒（逾時未答亦計入連續答錯） */
  if (correct) {
    player.contrib.correct++; player.wrongStreak = 0;
    if (App.me && player.pid === App.me.pid) ArenaAudio.playCorrect();
  } else {
    player.wrongStreak++; player.wrongStreakMax = Math.max(player.wrongStreakMax, player.wrongStreak);
    if (App.me && player.pid === App.me.pid) ArenaAudio.playWrong();
    if (q) player.wrongQ.push({qid:q.id, stem:q.stem, correct:correctOptionText(q), explanation:q.explanation||''});
    if (player.wrongStreak >= 3) { player.answerLockUntil = sim.now + ANSWER_LOCK_MS; sim.log.push('🔒 '+player.profile.name+' 連續答錯 '+player.wrongStreak+' 次，答題鎖定 5 秒'); }
  }
  var prof = player.profile;
  var ws = weaponShape(prof);
  if (b.kind==='crystal') {
    var cr = sim.crystals.filter(function(c){return c.id===b.targetId;})[0];
    if (correct) { if (Math.random()<0.5){ player.buffAtkMul=1.25; player.buffUntil=sim.now+20000; sim.log.push('💎 '+prof.name+' 攻擊提升！'); } else { player.hp=Math.min(player.maxHp,player.hp+25); sim.log.push('💎 '+prof.name+' 回復體力'); } }
    else damagePlayer(sim, player, wrongDamageFor(prof, 'crystal', player.wrongStreak), 'battle');
    if (cr) cr.readyAt = sim.now + (correct?20000:10000);
  } else if (b.kind==='shield') {
    if (correct) { sim.shieldBreaks++; sim.teamBossCorrect++; if (sim.boss) { sim.boss.progress += 1; sim.boss.hp = Math.max(0, Math.round((sim.boss.progressNeeded - sim.boss.progress)*100)); } sim.log.push('🔓 護盾裂痕 '+sim.shieldBreaks+'/'+sim.shieldNeeded); if (sim.shieldBreaks>=sim.shieldNeeded && sim.boss){ sim.boss.shielded=false; sim.log.push('💥 '+sim.boss.name+'的護盾被打破了！全力攻擊！'); } }
    else damagePlayer(sim, player, wrongDamageFor(prof, 'shield', player.wrongStreak), 'battle');
  } else if (b.kind==='boss' && sim.boss) {
    if (correct) {
      var dmg = Math.round(prof.baseAtk * speedMul(elapsedMs, prof) * player.dmgMul * (sim.now<player.buffUntil?player.buffAtkMul:1)) + ws.extra;
      player.contrib.dmg += dmg;
      var gain = clamp(dmg / BOSS_REF_DMG, BOSS_GAIN_MIN, BOSS_GAIN_MAX);
      sim.boss.progress += gain; sim.teamBossCorrect++;
      sim.boss.hp = Math.max(0, Math.round((sim.boss.progressNeeded - sim.boss.progress)*100));
      sim.log.push('⚔️ '+prof.name+' 對 Boss 造成 '+dmg+' 傷害（進度 +'+gain.toFixed(2)+'，累計 '+sim.boss.progress.toFixed(1)+'/'+sim.boss.progressNeeded+'）');
      if (sim.boss.progress >= sim.boss.progressNeeded) { sim.boss.hp = 0; endMatch(sim, true); }
    } else damagePlayer(sim, player, wrongDamageFor(prof, 'boss', player.wrongStreak), 'battle');
  } else if (b.kind==='monster') {
    var mon = sim.monsters.filter(function(m){return m.id===b.targetId;})[0];
    if (correct && mon) {
      var mdmg = Math.round(prof.baseAtk * speedMul(elapsedMs, prof) * player.dmgMul * (sim.now<player.buffUntil?player.buffAtkMul:1)) + ws.extra;
      if (ws.slow) mon.slowUntil = sim.now+ws.slow;
      damageMonster(sim, player, mon, mdmg);
    } else if (!correct) damagePlayer(sim, player, wrongDamageFor(prof, 'monster', player.wrongStreak), 'battle');
  }
  delete sim.battles[player.pid];
  player.battleCdUntil = sim.now+1500;
  player.invulnUntil = Math.max(player.invulnUntil, sim.now+1500);
}

function playerAttack(sim, p) {
  if (p.state!=='alive' || sim.battles[p.pid] || sim.now<p.atkCd) return;
  p.atkCd = sim.now+450; p.revealUntil = sim.now+2000;
  if (App.me && p.pid === App.me.pid) ArenaAudio.playSlash();
  var gx = Math.round(p.x), gy = Math.round(p.y);
  var tiles = attackTiles(p.profile, gx, gy, p.dir);
  var ws = weaponShape(p.profile);
  var dVec = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[p.dir] || [0,1];
  var slashX = p.x + dVec[0] * 0.85, slashY = p.y + dVec[1] * 0.85;
  // Boss 優先
  if (sim.boss && (tiles.some(function(t){return Math.abs(t.x-sim.boss.x)<=1&&Math.abs(t.y-sim.boss.y)<=1;}) || Math.hypot(slashX-sim.boss.x, slashY-sim.boss.y)<=1.65)) {
    startBattle(sim, p, sim.boss.shielded?'shield':'boss', sim.boss); return;
  }
  // 小怪（格點或浮點近戰距離）
  for (var i=0;i<tiles.length;i++) {
    var mon = occupiedByMonster(sim, tiles[i].x, tiles[i].y);
    if (mon) { startBattle(sim, p, 'monster', mon); return; }
  }
  for (var mIdx=0; mIdx<sim.monsters.length; mIdx++) {
    var mObj = sim.monsters[mIdx];
    var mHitR = ws.shape==='ring' ? 1.55 : 1.05;
    var mRefX = ws.shape==='ring' ? p.x : slashX, mRefY = ws.shape==='ring' ? p.y : slashY;
    if (Math.hypot(mObj.x - mRefX, mObj.y - mRefY) <= mHitR) { startBattle(sim, p, 'monster', mObj); return; }
  }
  // 木箱
  for (var j=0;j<tiles.length;j++) {
    var key = tiles[j].x+','+tiles[j].y;
    if (sim.crates[key]) {
      delete sim.crates[key]; p.contrib.crates++; maybeDrop(sim, tiles[j].x, tiles[j].y, false);
      if (App.me && p.pid === App.me.pid) ArenaAudio.playCrate();
      if (ws.shape!=='ray') return;
    }
  }
  var cKeys = Object.keys(sim.crates);
  for (var ck=0; ck<cKeys.length; ck++) {
    var cp = cKeys[ck].split(',');
    if (Math.hypot(+cp[0] - slashX, +cp[1] - slashY) <= 0.85) {
      delete sim.crates[cKeys[ck]]; p.contrib.crates++; maybeDrop(sim, +cp[0], +cp[1], false);
      if (App.me && p.pid === App.me.pid) ArenaAudio.playCrate();
      if (ws.shape!=='ray') return;
    }
  }
}
function canStandAt(sim, nx, ny) {
  var r = PLAYER_RADIUS;
  var corners = [[nx - r, ny - r], [nx + r, ny - r], [nx - r, ny + r], [nx + r, ny + r]];
  for (var i = 0; i < corners.length; i++) {
    if (!passable(sim, Math.round(corners[i][0]), Math.round(corners[i][1]))) return false;
  }
  if (sim.boss && Math.hypot(nx - sim.boss.x, ny - sim.boss.y) < 0.82) return false;
  return true;
}
function checkTileInteractions(sim, p) {
  sim.drops = sim.drops.filter(function(dr){
    if (Math.hypot(p.x - dr.x, p.y - dr.y) < 0.72) {
      if (dr.kind==='heal') p.hp=Math.min(p.maxHp,p.hp+30);
      else if (dr.kind==='shield') p.shieldUntil=sim.now+15000;
      else if (dr.kind==='speed') p.speedUntil=sim.now+10000;
      else if (dr.kind==='coin') p.contrib.coins+=10;
      if (App.me && p.pid === App.me.pid) ArenaAudio.playPickup();
      return false;
    } return true;
  });
  sim.crystals.forEach(function(c){
    if (Math.hypot(p.x - c.x, p.y - c.y) < 0.65 && sim.now>=c.readyAt && !sim.battles[p.pid]) startBattle(sim,p,'crystal',c);
  });
  for (var i=0; i<sim.monsters.length; i++) {
    var mon = sim.monsters[i];
    if (Math.hypot(p.x - mon.x, p.y - mon.y) < 0.68 && sim.now>=p.battleCdUntil && !sim.battles[p.pid]) {
      startBattle(sim,p,'monster',mon); break;
    }
  }
}
function playerMoveContinuous(sim, p, vx, vy, dt) {
  if (p.state!=='alive' || sim.battles[p.pid]) return;
  var len = Math.hypot(vx, vy);
  if (len < 0.01) return;
  var nxDir = vx / len, nyDir = vy / len;
  p.dir = Math.abs(nxDir) >= Math.abs(nyDir) ? (nxDir >= 0 ? 'right' : 'left') : (nyDir >= 0 ? 'down' : 'up');
  var speed = sim.now < p.speedUntil ? PLAYER_BOOST_SPEED : PLAYER_SPEED;
  var step = speed * ((dt || 16) / 1000);

  if (Math.abs(nxDir) > 0.01) {
    var tryX = p.x + nxDir * step;
    if (canStandAt(sim, tryX, p.y)) { p.x = tryX; }
    else {
      var snapY = Math.round(p.y);
      if (Math.abs(snapY - p.y) > 0.04) {
        var slideY = p.y + Math.sign(snapY - p.y) * Math.min(0.08, Math.abs(snapY - p.y));
        if (canStandAt(sim, tryX, slideY)) { p.x = tryX; p.y = slideY; }
      }
    }
  }
  if (Math.abs(nyDir) > 0.01) {
    var tryY = p.y + nyDir * step;
    if (canStandAt(sim, p.x, tryY)) { p.y = tryY; }
    else {
      var snapX = Math.round(p.x);
      if (Math.abs(snapX - p.x) > 0.04) {
        var slideX = p.x + Math.sign(snapX - p.x) * Math.min(0.08, Math.abs(snapX - p.x));
        if (canStandAt(sim, slideX, tryY)) { p.x = slideX; p.y = tryY; }
      }
    }
  }
  checkTileInteractions(sim, p);
}
function playerMove(sim, p, dir) {
  if (p.state!=='alive' || sim.battles[p.pid]) return;
  p.dir = dir;
  var stepMs = sim.now<p.speedUntil ? 100 : 150;
  if (sim.now<p.moveCd) return;
  var d = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[dir];
  var nx=Math.round(p.x)+d[0], ny=Math.round(p.y)+d[1];
  if (!passable(sim,nx,ny)) return;
  if (sim.boss && Math.abs(nx-sim.boss.x)<=0 && Math.abs(ny-sim.boss.y)<=0) return;
  p.x=nx; p.y=ny; p.moveCd = sim.now+stepMs;
  checkTileInteractions(sim, p);
}
function usePotion(sim, p) {
  if (p.state!=='alive'||p.potions<=0) return;
  p.potions--; p.hp=Math.min(p.maxHp,p.hp+40);
  if (App.me && p.pid === App.me.pid) ArenaAudio.playPotion();
}
function aiStep(sim, p) {
  if (p.state!=='alive') return; /* 死亡等待復活期間 AI 不行動 */
  if (sim.now<p.aiNext) return;
  p.aiNext = sim.now+220;
  var b = sim.battles[p.pid];
  if (b) {
    if (sim.now-b.startedAt > 1800) {
      var acc = sim.settings.aiLevel==='easy'?0.55:0.75;
      var q=(window.U3_QUESTIONS||[]).filter(function(x){return x.id===b.qid;})[0];
      var ans = Math.random()<acc ? correctOptionText(q) : b.options[Math.floor(Math.random()*b.options.length)];
      resolveBattle(sim,p,b,ans,sim.now-b.startedAt);
    }
    return;
  }
  if (p.hp < p.maxHp*0.35 && p.potions>0) { usePotion(sim,p); return; }
  // 目標：Boss > 最近小怪 > 水晶 > 木箱（死亡改為 10 秒自動復活，不再救援）
  var target=null;
  if (sim.boss) target={x:sim.boss.x,y:sim.boss.y,boss:true};
  else if (sim.monsters.length) { var m=sim.monsters.slice().sort(function(a,b2){return dist2(p,a)-dist2(p,b2);})[0]; target={x:m.x,y:m.y,mon:m}; }
  else { var cr=sim.crystals.filter(function(c){return sim.now>=c.readyAt;})[0]; if(cr) target={x:cr.x,y:cr.y}; }
  if (!target) { var ck=Object.keys(sim.crates)[0]; if(ck){var parts=ck.split(','); target={x:+parts[0],y:+parts[1],crate:true};} }
  if (!target) return;
  var dx=target.x-p.x, dy=target.y-p.y;
  var adx=Math.abs(dx), ady=Math.abs(dy);
  var inRange = target.boss ? (adx<=2&&ady<=2) : (adx+ady<=1);
  if (inRange && (target.mon||target.boss)) {
    p.dir = adx>=ady ? (dx>0?'right':'left') : (dy>0?'down':'up');
    playerAttack(sim,p); return;
  }
  if (target.crate && adx+ady<=1) { p.dir = adx>=ady?(dx>0?'right':'left'):(dy>0?'down':'up'); playerAttack(sim,p); return; }
  var dirs=[];
  if (adx>=ady){ dirs.push(dx>0?'right':'left'); dirs.push(dy>0?'down':'up'); } else { dirs.push(dy>0?'down':'up'); dirs.push(dx>0?'right':'left'); }
  // 前方是木箱就先打箱開路
  var d0={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[dirs[0]];
  if (sim.crates[(p.x+d0[0])+','+(p.y+d0[1])]) { p.dir=dirs[0]; playerAttack(sim,p); return; }
  dirs.push('up','down','left','right');
  var moved=false;
  for (var i=0;i<dirs.length;i++){ var ox=p.x,oy=p.y; playerMove(sim,p,dirs[i]); if(p.x!==ox||p.y!==oy){moved=true;break;} }
  if (!moved) { // 被木箱包圍：打任意相鄰木箱
    var around=[[1,0,'right'],[-1,0,'left'],[0,1,'down'],[0,-1,'up']];
    for (var k=0;k<around.length;k++){ if(sim.crates[(p.x+around[k][0])+','+(p.y+around[k][1])]){ p.dir=around[k][2]; playerAttack(sim,p); break; } }
  }
}
function bossStep(sim, dt) {
  var boss=sim.boss; if(!boss) return;
  boss.moveCd-=dt; boss.fireCd-=dt;
  var leader=leaderPlayer(sim);
  if (boss.moveCd<=0 && leader) {
    boss.moveCd=1200;
    var dx=leader.x-boss.x, dy=leader.y-boss.y;
    var nx=boss.x+(Math.abs(dx)>=Math.abs(dy)?Math.sign(dx):0), ny=boss.y+(Math.abs(dx)>=Math.abs(dy)?0:Math.sign(dy));
    if (passable(sim,nx,ny,true)) { boss.x=nx; boss.y=ny; }
  }
  if (boss.fireCd<=0 && leader) {
    boss.fireCd=4000;
    var base=Math.atan2(leader.y-boss.y, leader.x-boss.x);
    [-0.5,0,0.5].forEach(function(off){
      var a=base+off;
      sim.projectiles.push({x:boss.x,y:boss.y,dx:Math.cos(a),dy:Math.sin(a),life:2400});
    });
  }
  // 接觸傷害
  alivePlayers(sim).forEach(function(p){ if(Math.abs(p.x-boss.x)<=1&&Math.abs(p.y-boss.y)<=1) damagePlayer(sim,p,contactDamage(p.profile,boss.atk),'contact'); });
}
function projectileStep(sim, dt) {
  sim.projectiles = sim.projectiles.filter(function(pr){
    pr.life-=dt; if(pr.life<=0) return false;
    pr.x+=pr.dx*dt/150; pr.y+=pr.dy*dt/150;
    var tx=Math.round(pr.x), ty=Math.round(pr.y);
    if (tileAt(tx,ty)==='#'||sim.crates[tx+','+ty]) return false;
    var hit=null;
    alivePlayers(sim).forEach(function(p){ if(Math.hypot(p.x-pr.x, p.y-pr.y)<0.62) hit=p; });
    if (hit) { damagePlayer(sim,hit, (hit.profile.skills.indexOf('patrol_guard')>=0?Math.round(BOSS_PROJ_DMG*0.7):BOSS_PROJ_DMG),'proj'); return false; }
    return true;
  });
}
function monsterStep(sim, dt) {
  sim.monsters.forEach(function(m){
    m.moveCd-=dt; if(m.moveCd>0) return;
    m.moveCd = sim.now<m.slowUntil?1400:700;
    var ps=alivePlayers(sim); if(!ps.length) return;
    var t=ps.slice().sort(function(a,b){return dist2(m,a)-dist2(m,b);})[0];
    var dx=t.x-m.x, dy=t.y-m.y;
    var nx=m.x+(Math.abs(dx)>=Math.abs(dy)?Math.sign(dx):0), ny=m.y+(Math.abs(dx)>=Math.abs(dy)?0:Math.sign(dy));
    if (passable(sim,nx,ny)&&!occupiedByMonster(sim,nx,ny)) { m.x=nx; m.y=ny; }
    ps.forEach(function(p){ if(Math.hypot(p.x-m.x, p.y-m.y)<0.68&&sim.now>=p.battleCdUntil&&!sim.battles[p.pid]) startBattle(sim,p,'monster',m); });
  });
}
function simTick(sim, inputs, dt) {
  sim.now += dt;
  if (sim.phase==='countdown') { sim.t+=dt; if(sim.t>=3000){sim.phase='play'; sim.t=0;} return; }
  if (sim.phase!=='play') return;
  sim.t+=dt; sim.timeLeft-=dt/1000;
  Object.keys(sim.players).forEach(function(k){
    var p=sim.players[k];
    /* 死亡 10 秒後在出生角落復活：50% 血量＋2 秒無敵 */
    if (p.state==='dead' && sim.now>=p.respawnAt) {
      p.state='alive'; p.x=SPAWNS[p.idx].x; p.y=SPAWNS[p.idx].y; p.dir='down';
      p.hp=Math.round(p.maxHp*REVIVE_HP_RATIO); p.invulnUntil=sim.now+REVIVE_INVULN_MS;
      p.moveCd=0; p.atkCd=0;
      sim.log.push('✨ '+p.profile.name+' 復活了！');
    }
    if (p.ai) aiStep(sim,p);
    else {
      var inp=inputs[p.pid]||{};
      if (inp.vx || inp.vy) playerMoveContinuous(sim, p, inp.vx, inp.vy, dt);
      else if (inp.dir) {
        var dm = {up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[inp.dir];
        if (dm) playerMoveContinuous(sim, p, dm[0], dm[1], dt);
      }
      if (inp.atk && inp.atk!==p._lastAtk) { p._lastAtk=inp.atk; playerAttack(sim,p); }
      if (inp.potion && inp.potion!==p._lastPotion) { p._lastPotion=inp.potion; usePotion(sim,p); }
      if (inp.answer && sim.battles[p.pid] && inp.answer.battleId===sim.battles[p.pid].id) {
        resolveBattle(sim,p,sim.battles[p.pid],inp.answer.text,sim.now-sim.battles[p.pid].startedAt);
      }
    }
    var b=sim.battles[p.pid];
    if (b && sim.now>b.deadline) resolveBattle(sim,p,b,'',30000);
  });
  monsterStep(sim,dt);
  if (!sim.bossSpawned && sim.monsters.length===0) spawnBoss(sim);
  bossStep(sim,dt); projectileStep(sim,dt);
  /* 全隊同時死亡時 Boss 戰繼續計時、Boss 進度不重置，逾時判敗 */
  if (sim.timeLeft<=0) endMatch(sim,false);
}
function contributionScore(p){ return p.contrib.dmg + p.contrib.correct*20 + p.contrib.kills*30 + p.contrib.crates*5 - (p.deaths||0)*20; }
function endMatch(sim, win) {
  if (sim.phase==='done') return;
  sim.phase='done';
  var ps=Object.keys(sim.players).map(function(k){return sim.players[k];});
  ps.sort(function(a,b){return contributionScore(b)-contributionScore(a);});
  function top(key){ var best=null,bv=-1; ps.forEach(function(p){ if(p.contrib[key]>bv){bv=p.contrib[key];best=p;} }); return bv>0?best:null; }
  var titles={};
  var t1=top('dmg'); if(t1) titles[t1.pid]=(titles[t1.pid]||[]).concat(['最強火力']);
  var t2=top('correct'); if(t2) titles[t2.pid]=(titles[t2.pid]||[]).concat(['答題王']);
  var t3=null; ps.forEach(function(p){ if(p.contrib.answered>0 && (!t3 || p.deaths<t3.deaths || (p.deaths===t3.deaths && p.contrib.correct>t3.contrib.correct))) t3=p; }); if(t3) titles[t3.pid]=(titles[t3.pid]||[]).concat(['堅韌不倒']);
  var t4=top('crates'); if(t4) titles[t4.pid]=(titles[t4.pid]||[]).concat(['破箱高手']);
  var _bd=bossDef(sim.bossDefId)||{};
  sim.result={ win:win, endedAt:sim.now, scope:sim.settings.scope, bossId:sim.bossDefId, bossName:_bd.name||'Boss',
    players: ps.map(function(p){
      var score=contributionScore(p);
      var coins = win ? Math.min(120, 60+Math.round(score/10)) + p.contrib.coins : Math.min(50, 20+Math.round(score/20)) + p.contrib.coins;
      return { pid:p.pid, name:p.profile.name, classCode:p.profile.classCode, seatNo:p.profile.seatNo, slotId:p.profile.slotId, ai:p.ai,
        score:score, coins:coins, titles:(titles[p.pid]||[]).concat(win?['競技場勇士']:[]),
        deaths:p.deaths||0, wrongCount:p.contrib.answered-p.contrib.correct, wrongStreakMax:p.wrongStreakMax||0,
        contrib:p.contrib, wrongQ:p.wrongQ, accuracy: p.contrib.answered? Math.round(p.contrib.correct/p.contrib.answered*100):0 };
    })};
}
function snapshot(sim) {
  return {
    phase:sim.phase, t:sim.t, timeLeft:Math.ceil(sim.timeLeft),
    crates:Object.keys(sim.crates), drops:sim.drops, monsters:sim.monsters, projectiles:sim.projectiles,
    boss:sim.boss, bossDefId:sim.bossDefId, shieldBreaks:sim.shieldBreaks, teamBossCorrect:sim.teamBossCorrect, crystals:sim.crystals.map(function(c){return {id:c.id,x:c.x,y:c.y,ready:sim.now>=c.readyAt};}),
    players:Object.keys(sim.players).map(function(k){ var p=sim.players[k]; return {pid:p.pid,idx:p.idx,x:p.x,y:p.y,dir:p.dir,hp:p.hp,maxHp:p.maxHp,state:p.state,potions:p.potions,profile:p.profile,contrib:p.contrib,deaths:p.deaths||0,wrongStreak:p.wrongStreak||0,respawnLeft: p.state==='dead'? Math.max(0,Math.ceil((p.respawnAt-sim.now)/1000)):0, lockLeft: Math.max(0,Math.ceil((p.answerLockUntil-sim.now)/1000)), hidden: tileAt(p.x,p.y)==='g'&&sim.now>=p.revealUntil, buff: sim.now<p.buffUntil, inBattle: !!sim.battles[p.pid]}; }),
    battles:sim.battles, result:sim.result, log:sim.log.slice(-6)
  };
}

/* ---------- 傳輸層 ---------- */
var App = {
  me:null, account:null, slotId:'1', mode:null, // local | firebase
  roomCode:null, isHost:false, sim:null, snap:null, inputs:{},
  settings:{scope:'mix', handicap:false, handicapPct:20, aiLevel:'normal', matchSec:MATCH_SEC_DEFAULT, bossId:null},
  matchNo:0, _curMatchNo:0, _hostMatchNo:0, lastProfiles:null,
  db:null, roomRef:null, tickTimer:null, syncTimer:null, lastStateAt:0,
  localMatches:[], testMode:false
};
function fbDb(){
  if (App.db) return App.db;
  if (!window.firebase || !firebase.database) return null;
  try {
    if (!firebase.apps.length) firebase.initializeApp({apiKey:'<redacted>',authDomain:'lingyi-607.firebaseapp.com',databaseURL:'https://lingyi-607-default-rtdb.asia-southeast1.firebasedatabase.app',projectId:'lingyi-607',storageBucket:'lingyi-607.firebasestorage.app',messagingSenderId:'834382942899',appId:'1:834382942899:web:5b4b2192c1875ee995d6c6'});
    App.db=firebase.database();
  } catch(e){ App.db=null; }
  return App.db;
}
function makeRoomCode(){ return String(Math.floor(1000+Math.random()*9000)); }
function aiProfile(i, level) {
  return { pid:'AI_'+i, classCode:'AI', seatNo:'A'+i, slotId:'1', name:'AI同學'+i, heroId:['zhen','boy','girl'][i%3],
    level:level||5, maxHp:150, baseAtk:45, equipped:{weapon:'eq_wpn_earth_god_staff'}, skills:['aoe_earth_pulse'], weaponId:'eq_wpn_earth_god_staff', policeSet:false, ai:true };
}
/* 本地模式：房主模擬在本機跑（單人練習/測試） */
function startLocalMatch(profiles) {
  App.mode='local'; App.isHost=true; App.lastProfiles=profiles;
  App.settings.bossId=pickRandomBossId(); /* 每局重新隨機 Boss */
  App.matchNo=(App.matchNo||0)+1; App._curMatchNo=App.matchNo;
  resetVisState();
  App.sim=createSim(App.settings, profiles);
  App.snap=snapshot(App.sim);
  clearInterval(App.tickTimer);
  if (App.localRafId && typeof window!=='undefined' && typeof window.cancelAnimationFrame==='function') {
    window.cancelAnimationFrame(App.localRafId); App.localRafId=0;
  }
  showScreen('game');
  ArenaAudio.startBgm('normal');
  if (typeof window!=='undefined' && typeof window.requestAnimationFrame==='function') {
    var lastTs=0, lastHudAt=0;
    function localFrame(ts) {
      if (!App.sim || App.mode!=='local') { App.localRafId=0; return; }
      var dt = lastTs ? Math.min(50, Math.max(8, ts - lastTs)) : 16;
      lastTs = ts;
      simTick(App.sim, App.inputs, dt);
      App.snap=snapshot(App.sim);
      renderCanvas(dt/1000);
      renderBattle(App.snap);
      if (ts - lastHudAt > 120 || App.sim.phase==='done') { lastHudAt=ts; renderHud(App.snap); }
      if (App.sim.phase==='done') { App.localRafId=0; onMatchDone(App.sim.result); return; }
      App.localRafId = window.requestAnimationFrame(localFrame);
    }
    App.localRafId = window.requestAnimationFrame(localFrame);
  } else {
    App.tickTimer=setInterval(function(){
      simTick(App.sim, App.inputs, TICK_MS);
      App.snap=snapshot(App.sim);
      render();
      if (App.sim.phase==='done'){ clearInterval(App.tickTimer); onMatchDone(App.sim.result); }
    }, TICK_MS);
  }
}
/* Firebase 模式 */
function fbCreateRoom() {
  var db=fbDb(); if(!db){ toast('Firebase 未載入，改用單人練習模式'); startSolo(); return; }
  App.roomCode=makeRoomCode(); App.mode='firebase'; App.isHost=true;
  App.roomRef=db.ref(RTDB_ARENA+'/rooms/'+App.roomCode);
  var players={}; players[App.me.pid]=App.me;
  App._curMatchNo=0; App._hostMatchNo=0; App._doneShown=false;
  App.roomRef.set({host:App.me.pid, phase:'lobby', matchNo:0, settings:App.settings, players:players, createdAt:Date.now(), heartbeat:Date.now()});
  App.roomRef.child('players/'+App.me.pid).onDisconnect().remove();
  watchRoom(); showLobby();
}
function fbJoinRoom(code) {
  var db=fbDb(); if(!db){ toast('Firebase 未載入'); return; }
  App.roomCode=code; App.mode='firebase'; App.isHost=false;
  App.roomRef=db.ref(RTDB_ARENA+'/rooms/'+code);
  App.roomRef.once('value').then(function(s){
    if(!s.exists()){ toast('找不到房間 '+code); return; }
    App.roomRef.child('players/'+App.me.pid).set(App.me);
    App.roomRef.child('players/'+App.me.pid).onDisconnect().remove();
    watchRoom(); showLobby();
  });
}
function watchRoom() {
  App.roomRef.on('value', function(s){
    var v=s.val(); if(!v) return;
    App.settings=v.settings||App.settings;
    if (v.phase==='closed') { toast('房主已解散房間'); leaveRoomCleanup(); showScreen('menu'); return; }
    if (v.phase==='lobby') renderLobby(v);
    if (v.phase==='play' && (v.matchNo||0)!==App._curMatchNo) {
      App._curMatchNo=v.matchNo||0; App._doneShown=false; App.snap=null;
      resetVisState();
      showScreen('game');
      if (App.isHost && App._hostMatchNo!==App._curMatchNo) { App._hostMatchNo=App._curMatchNo; hostLoop(v); }
    }
    if (v.state) { App.snap=v.state; App.lastStateAt=Date.now(); if(!App.isHost) render(); }
    if (v.phase==='done' && v.result && !App._doneShown) { App._doneShown=true; onMatchDone(v.result); }
  });
  App.roomRef.child('inputs').on('value', function(s){ if(App.isHost) App.inputs=s.val()||{}; });
  // 房主心跳監看：房主離線時由下一位真人接管
  setInterval(function(){
    if (App.mode!=='firebase'||App.isHost||!App.roomRef) return;
    App.roomRef.once('value').then(function(s){ var v=s.val(); if(v&&v.phase==='play'&&Date.now()-(v.heartbeat||0)>6000){ App.isHost=true; App.roomRef.child('host').set(App.me.pid); toast('房主離線，由你接管裁決'); hostLoop(v,true); } });
  }, 3000);
}
function hostLoop(roomVal, resume) {
  var profiles=Object.keys(roomVal.players||{}).map(function(k){return roomVal.players[k];});
  var aiN=1;
  while (profiles.length<4) profiles.push(aiProfile(aiN++, App.me.level));
  App.sim=createSim(App.settings, profiles.slice(0,4));
  if (resume && App.snap) { /* 以最後快照重建血量/位置/死亡狀態（簡化接管） */ App.snap.players.forEach(function(sp){ var p=App.sim.players[sp.pid]; if(p){p.x=sp.x;p.y=sp.y;p.hp=sp.hp;p.deaths=sp.deaths||0; if(sp.state==='dead'){p.state='dead';p.respawnAt=App.sim.now+(sp.respawnLeft||10)*1000;} } }); App.sim.phase='play'; }
  clearInterval(App.tickTimer); clearInterval(App.syncTimer);
  App.tickTimer=setInterval(function(){
    simTick(App.sim, App.inputs, TICK_MS);
    App.snap=snapshot(App.sim); render();
    if (App.sim.phase==='done'){ clearInterval(App.tickTimer); clearInterval(App.syncTimer);
      App.roomRef.update({phase:'done', result:App.sim.result, state:App.snap});
      saveMatchRecord(App.sim.result); onMatchDone(App.sim.result); }
  }, TICK_MS);
  App.syncTimer=setInterval(function(){ App.roomRef.update({state:App.snap, heartbeat:Date.now()}); }, STATE_SYNC_MS);
}
/* ---------- 再來一場 / 解散 / 離開房間 ---------- */
function rematch() {
  if (App.mode==='local') { if (App.lastProfiles) startLocalMatch(App.lastProfiles); return; }
  if (App.mode==='firebase' && App.isHost && App.roomRef) {
    App.settings.bossId=pickRandomBossId(); /* 房主決定本局 Boss 並同步全房 */
    App._doneShown=false;
    App.roomRef.update({phase:'play', matchNo:(App._curMatchNo||0)+1, settings:App.settings, result:null, state:null, inputs:null});
  }
}
function dissolveRoom() {
  if (App.mode==='firebase' && App.isHost && App.roomRef) {
    App.roomRef.update({phase:'closed'});
    var ref=App.roomRef; setTimeout(function(){ ref.remove(); }, 1500);
  }
  leaveRoomCleanup(); showScreen('menu');
}
function leaveRoom() {
  if (App.mode==='firebase' && App.roomRef && App.me) App.roomRef.child('players/'+App.me.pid).remove();
  leaveRoomCleanup(); showScreen('menu');
}
function leaveRoomCleanup() {
  clearInterval(App.tickTimer); clearInterval(App.syncTimer);
  if (App.roomRef) { try { App.roomRef.off(); } catch(e){} }
  App.roomRef=null; App.roomCode=null; App.mode=null; App.isHost=false; App.sim=null; App.snap=null; App._curMatchNo=0; App._hostMatchNo=0; App._doneShown=false;
}
function sendInput(patch) {
  if (App.mode==='local') { App.inputs[App.me.pid]=Object.assign(App.inputs[App.me.pid]||{}, patch); return; }
  if (App.mode==='firebase' && App.roomRef) {
    if (App.isHost) { App.inputs[App.me.pid]=Object.assign(App.inputs[App.me.pid]||{}, patch); }
    else App.roomRef.child('inputs/'+App.me.pid).update(patch);
  }
}
function startSolo(){ var ps=[App.me]; for(var i=1;i<4;i++) ps.push(aiProfile(i, App.me.level)); startLocalMatch(ps); }

/* ---------- 獎勵寫回（只寫獎勵欄位，不動主線進度） ---------- */
function writeRewards(result) {
  var mine=result.players.filter(function(p){return p.pid===App.me.pid;})[0];
  if (!mine || App.testMode) return Promise.resolve(mine);
  var tasks=[];
  // 1) 競技場戰績/稱號 → arena 專屬路徑
  var db=fbDb();
  if (db) {
    var ref=db.ref(RTDB_ARENA+'/players/'+App.me.classCode+'/'+App.me.seatNo);
    tasks.push(ref.once('value').then(function(s){
      var cur=s.val()||{matches:0,wins:0,titles:{},cape:false,totalAnswered:0,totalCorrect:0,wrongCounts:{}};
      cur.matches=(cur.matches||0)+1; if(result.win) cur.wins=(cur.wins||0)+1;
      cur.totalAnswered=(cur.totalAnswered||0)+mine.contrib.answered;
      cur.totalCorrect=(cur.totalCorrect||0)+mine.contrib.correct;
      cur.wrongCounts=cur.wrongCounts||{};
      (mine.wrongQ||[]).forEach(function(w){ cur.wrongCounts[w.qid]=(cur.wrongCounts[w.qid]||0)+1; });
      mine.titles.forEach(function(t){ cur.titles[t]=true; });
      if (result.win) cur.cape=true;
      cur.lastAt=Date.now();
      return ref.set(cur);
    }));
  }
  // 2) 主線金幣 + 披風入背包：讀帳號→只改 coins/inventory→以 U3_SAVE 規格化寫回
  if (window.U3_SAVE) {
    tasks.push(window.U3_SAVE.loadStudentStateOnce(App.me.seatNo, App.me.classCode).then(function(res){
      var acc=(res&&res.record!==undefined)?res.record:res;
      if(!acc||!acc.slots||!acc.slots[App.me.slotId]) return;
      var slot=JSON.parse(JSON.stringify(acc.slots[App.me.slotId]));
      slot.progress.coins=(slot.progress.coins||0)+mine.coins;
      if (result.win && slot.progress.inventory.indexOf(ARENA_CAPE_ID)<0) slot.progress.inventory.push(ARENA_CAPE_ID);
      window.U3_SAVE.saveSlotRecord(acc, App.me.slotId, slot, true);
    }).catch(function(){}));
  }
  return Promise.all(tasks).then(function(){ return mine; });
}
function saveMatchRecord(result) {
  var rec={at:Date.now(), room:App.roomCode||'local', matchNo:App._curMatchNo||App.matchNo||1, win:result.win, scope:result.scope, bossId:result.bossId||null, bossName:result.bossName||'', players:result.players};
  App.localMatches.push(rec);
  var db=fbDb(); if(db && !App.testMode) db.ref(RTDB_ARENA+'/matches').push(rec);
}
function buildCsv(matches) {
  var lines=['時間,房號,場次,勝負,Boss,題目範圍,班級,座號,姓名,AI,分數,金幣,傷害,答對,答題數,答對率%,答錯,最長連續答錯,死亡次數,擊殺,破箱,稱號'];
  matches.forEach(function(m){
    m.players.forEach(function(p){
      lines.push([new Date(m.at).toLocaleString('zh-TW'), m.room, m.matchNo||1, m.win?'勝':'敗', m.bossName||'', SCOPE_LABEL[m.scope]||m.scope, p.classCode, p.seatNo, p.name, p.ai?'AI':'', p.score, p.coins, p.contrib.dmg, p.contrib.correct, p.contrib.answered, p.accuracy, (p.wrongCount!=null?p.wrongCount:(p.contrib.answered-p.contrib.correct)), p.wrongStreakMax||0, p.deaths||0, p.contrib.kills, p.contrib.crates, (p.titles||[]).join('|')].join(','));
    });
  });
  return lines.join('\n');
}
function downloadCsv() {
  var csv='\uFEFF'+buildCsv(App.localMatches);
  var a=document.createElement('a');
  a.href='data:text/csv;charset=utf-8,'+encodeURIComponent(csv);
  a.download='arena-results.csv'; a.click();
}

/* ---------- 畫面 ---------- */
var imgCache={};
function img(src){ if(!src) return null; if(!imgCache[src]){ var i=new Image(); i.src=src; imgCache[src]=i; } return imgCache[src]; }
function drawImg(ctx, src, x, y, w, h, flip) {
  var i=img(src); if(!i||!i.complete||!i.naturalWidth) return false;
  ctx.save(); if(flip){ ctx.translate(x+w,y); ctx.scale(-1,1); ctx.drawImage(i,0,0,w,h); } else ctx.drawImage(i,x,y,w,h); ctx.restore(); return true;
}
function heroSprite(profile, dir) {
  var A=window.U3_ART||{}; var bodies=A.HERO_BODIES||{};
  var b=bodies[profile.heroId]||bodies.zhen; if(!b) return null;
  return dir==='left'?b.right:(b[dir]||b.down);
}
var visState = { players: {}, monsters: {}, boss: null, rafId: 0, lastTs: 0 };
function resetVisState() {
  visState.players = {};
  visState.monsters = {};
  visState.boss = null;
}
function lerpEntity(cur, tx, ty, alpha) {
  if (!cur || Math.hypot(tx - cur.x, ty - cur.y) > 2.5) {
    return { x: tx, y: ty, moving: false };
  }
  var dx = tx - cur.x, dy = ty - cur.y;
  var moving = Math.hypot(dx, dy) > 0.03;
  return { x: cur.x + dx * alpha, y: cur.y + dy * alpha, moving: moving };
}
function startRenderLoop() {
  if (visState.rafId || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  visState.lastTs = 0;
  function frame(ts) {
    if (!App.snap || ($('screen-game') && $('screen-game').classList.contains('hidden'))) {
      visState.rafId = 0;
      return;
    }
    var dtSec = visState.lastTs ? Math.min(0.1, Math.max(0.008, (ts - visState.lastTs) / 1000)) : 0.016;
    visState.lastTs = ts;
    renderCanvas(dtSec);
    visState.rafId = window.requestAnimationFrame(frame);
  }
  visState.rafId = window.requestAnimationFrame(frame);
}
function stopRenderLoop() {
  if (visState.rafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(visState.rafId);
  }
  visState.rafId = 0;
}
function render() {
  var snap=App.snap; if(!snap) return;
  renderHud(snap); renderBattle(snap);
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    startRenderLoop();
  } else {
    renderCanvas(0.05);
  }
}
function renderCanvas(dtSec) {
  var snap=App.snap; if(!snap) return;
  var cv=$('arenaCanvas'); if(!cv) return;
  var ctx=null; try { ctx=cv.getContext('2d'); } catch(e) { ctx=null; }
  if (!ctx) return;
  var alpha = Math.min(1, (dtSec || 0.016) * 18);
  var nowMs = Date.now();
  var A=window.U3_ART||{};
  ctx.clearRect(0,0,cv.width,cv.height);
  for (var y=0;y<ROWS;y++) for (var x=0;x<COLS;x++) {
    var px=x*TILE, py=y*TILE, t=tileAt(x,y);
    if (t==='#') {
      ctx.fillStyle='#111827'; ctx.fillRect(px,py,TILE,TILE);
      ctx.fillStyle='#1E293B'; ctx.fillRect(px+2,py+2,TILE-4,TILE-6);
      ctx.fillStyle='#475569'; ctx.fillRect(px+2,py+2,TILE-4,3);
    } else {
      ctx.fillStyle=(x+y)%2?'#2B3445':'#313B4F'; ctx.fillRect(px,py,TILE,TILE);
      ctx.strokeStyle='rgba(15,23,42,0.35)'; ctx.lineWidth=1; ctx.strokeRect(px+0.5,py+0.5,TILE-1,TILE-1);
    }
    if (t==='g') {
      ctx.fillStyle='rgba(16,185,129,0.30)'; ctx.fillRect(px+3,py+3,TILE-6,TILE-6);
      ctx.strokeStyle='#34D399'; ctx.lineWidth=1.5; ctx.strokeRect(px+3,py+3,TILE-6,TILE-6);
      ctx.fillStyle='rgba(52,211,153,0.45)';
      ctx.beginPath(); ctx.arc(px+14,py+18,4,0,7); ctx.arc(px+30,py+26,4,0,7); ctx.arc(px+22,py+34,3.5,0,7); ctx.fill();
    }
  }
  // 廟埕中庭淡金圓陣
  var acx=COLS*TILE/2, acy=ROWS*TILE/2;
  ctx.save();
  ctx.strokeStyle='rgba(250,204,21,0.22)'; ctx.lineWidth=2.5;
  ctx.beginPath(); ctx.arc(acx,acy,TILE*3.1,0,Math.PI*2); ctx.stroke();
  ctx.beginPath(); ctx.arc(acx,acy,TILE*1.4,0,Math.PI*2); ctx.stroke();
  ctx.restore();
  snap.crates.forEach(function(k){ var p=k.split(','); var px=+p[0]*TILE, py=+p[1]*TILE; if(!drawImg(ctx,(A.PROP_SPRITES||{}).crate,px+4,py+6,TILE-8,TILE-8)){ ctx.fillStyle='#a9743c'; ctx.fillRect(px+6,py+8,TILE-12,TILE-12); ctx.strokeStyle='#6e451c'; ctx.strokeRect(px+6,py+8,TILE-12,TILE-12);} });
  snap.crystals.forEach(function(c){ if(!c.ready) return; var px=c.x*TILE+TILE/2, py=c.y*TILE+TILE/2; ctx.fillStyle='#7dd3fc'; ctx.beginPath(); ctx.moveTo(px,py-14); ctx.lineTo(px+10,py); ctx.lineTo(px,py+14); ctx.lineTo(px-10,py); ctx.closePath(); ctx.fill(); ctx.strokeStyle='#e0f2fe'; ctx.stroke(); });
  snap.drops.forEach(function(d){ var px=d.x*TILE+TILE/2, py=d.y*TILE+TILE/2; ctx.font='20px sans-serif'; ctx.textAlign='center'; ctx.fillText({heal:'❤️',shield:'🛡️',speed:'👟',coin:'🪙'}[d.kind]||'✨',px,py+7); });
  // 小怪（1.2 倍 + 平滑插值 + 陰影）
  snap.monsters.forEach(function(m){
    var vm = visState.monsters[m.id] = lerpEntity(visState.monsters[m.id], m.x, m.y, alpha);
    var s=Math.round(TILE*1.2), px=vm.x*TILE+TILE/2-s/2, py=vm.y*TILE+TILE-s+4;
    drawShadow(ctx, vm.x*TILE+TILE/2, vm.y*TILE+TILE-4, 16, 6);
    if(!drawImg(ctx,(A.MONSTER_SPRITES||{})[m.defId],px,py,s,s)){ ctx.fillStyle='#7c3aed'; ctx.beginPath(); ctx.arc(vm.x*TILE+24,vm.y*TILE+24,16,0,7); ctx.fill(); }
    hpBar(ctx,vm.x*TILE+6,vm.y*TILE+2,TILE-12,m.hp/m.maxHp,'#a78bfa');
  });
  // Boss（一般 1.9 倍；巨型 Boss 對齊 2.96 倍 + 平滑插值 + 陰影）
  if (snap.boss) {
    var b=snap.boss;
    visState.boss = lerpEntity(visState.boss, b.x, b.y, alpha);
    var _giantBoss = (b.defId==='boss_tech_dragon' || b.defId==='boss_bias_shadow');
    var vb=visState.boss, bs=Math.round(TILE*(_giantBoss?2.96:1.9)), bx=vb.x*TILE+TILE/2-bs/2, by=vb.y*TILE+TILE-bs+6;
    drawShadow(ctx, vb.x*TILE+TILE/2, vb.y*TILE+TILE-2, _giantBoss?40:26, _giantBoss?13:9);
    if (b.shielded){ ctx.strokeStyle='rgba(96,165,250,0.9)'; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(vb.x*TILE+24,vb.y*TILE+24,bs/2+4,0,7); ctx.stroke(); }
    if(!drawImg(ctx,(A.MONSTER_SPRITES||{})[b.defId],bx,by,bs,bs)){ ctx.fillStyle='#991b1b'; ctx.beginPath(); ctx.arc(vb.x*TILE+24,vb.y*TILE+24,30,0,7); ctx.fill(); }
    hpBar(ctx,vb.x*TILE+TILE/2-(_giantBoss?50:34),vb.y*TILE-14,_giantBoss?100:TILE+20,b.hp/b.maxHp,'#ef4444');
    drawPillLabel(ctx, b.name+(b.shielded?'（護盾 '+snap.shieldBreaks+'/2）':'（進度 '+(b.progress||0).toFixed(1)+'/'+(b.progressNeeded||24)+'）'), vb.x*TILE+24, vb.y*TILE-25, 'bold 12px sans-serif', '#FEF08A');
  }
  snap.projectiles.forEach(function(pr){
    var prx=pr.x*TILE+24, pry=pr.y*TILE+24;
    ctx.fillStyle='rgba(249,115,22,0.45)'; ctx.beginPath(); ctx.arc(prx,pry,11,0,7); ctx.fill();
    ctx.fillStyle='#F97316'; ctx.beginPath(); ctx.arc(prx,pry,7,0,7); ctx.fill();
    ctx.fillStyle='#FEF08A'; ctx.beginPath(); ctx.arc(prx,pry,3.5,0,7); ctx.fill();
  });
  // 玩家（平滑插值 + 移動律動 + 陰影）
  snap.players.forEach(function(p){
    var vp = visState.players[p.pid] = lerpEntity(visState.players[p.pid], p.x, p.y, alpha);
    var bob = vp.moving ? Math.sin(nowMs / 65) * 2.2 : 0;
    var px=vp.x*TILE, py=vp.y*TILE+bob;
    drawShadow(ctx, vp.x*TILE+TILE/2, vp.y*TILE+TILE-4, 15, 5.5);
    ctx.save(); if(p.hidden) ctx.globalAlpha=0.45; if(p.state!=='alive') ctx.globalAlpha=0.5;
    var spr=heroSprite(p.profile,p.dir);
    if(!drawImg(ctx,spr,px+2,py-8,TILE-4,TILE+8,p.dir==='left')){ ctx.fillStyle=['#2563eb','#dc2626','#16a34a','#d97706'][p.idx]; ctx.beginPath(); ctx.arc(px+24,py+24,16,0,7); ctx.fill(); }
    // 裝備圖層（紙娃娃）
    var layers=A.EQUIP_LAYERS||{};
    Object.keys(p.profile.equipped||{}).sort(function(a,b2){ var la=layers[p.profile.equipped[a]], lb=layers[p.profile.equipped[b2]]; return ((la&&la.layer)||0)-((lb&&lb.layer)||0); }).forEach(function(slot){
      var L=layers[p.profile.equipped[slot]]; if(!L) return;
      var src=p.dir==='left'?L.right:(L[p.dir]||L.down);
      drawImg(ctx,src,px+2,py-8,TILE-4,TILE+8,p.dir==='left');
    });
    ctx.restore();
    hpBar(ctx,px+4,py-14,TILE-8,p.hp/p.maxHp, p.pid===(App.me&&App.me.pid)?'#22c55e':'#facc15');
    if (p.inBattle) {
      ctx.save();
      ctx.strokeStyle='rgba(250,204,21,0.88)';
      ctx.lineWidth=2.5;
      ctx.beginPath();
      ctx.arc(vp.x*TILE+TILE/2, vp.y*TILE+TILE/2, TILE*0.56, 0, Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }
    var pTag=(p.ai?'🤖':'')+p.profile.name+(p.state==='dead'?' 💫'+(p.respawnLeft||0)+'秒':(p.inBattle?' 🛡️答題中':(p.lockLeft>0?' 🔒'+p.lockLeft+'秒':'')));
    drawPillLabel(ctx, pTag, px+24, py-24, 'bold 11px sans-serif', p.pid===(App.me&&App.me.pid)?'#86EFAC':'#F8FAFC');
  });
}
function drawShadow(ctx,cx,cy,rx,ry){
  ctx.save(); ctx.fillStyle='rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2); ctx.fill(); ctx.restore();
}
function drawPillLabel(ctx,text,cx,cy,font,color){
  ctx.save(); ctx.font=font; ctx.textAlign='center'; ctx.textBaseline='middle';
  var tw=Math.ceil(ctx.measureText(text).width)+10, th=16;
  ctx.fillStyle='rgba(15,23,42,0.82)';
  ctx.beginPath();
  if (typeof ctx.roundRect==='function') ctx.roundRect(cx-tw/2,cy-th/2,tw,th,6);
  else ctx.rect(cx-tw/2,cy-th/2,tw,th);
  ctx.fill();
  ctx.fillStyle=color||'#fff'; ctx.fillText(text,cx,cy+0.5);
  ctx.restore();
}
function hpBar(ctx,x,y,w,ratio,color){ ctx.fillStyle='rgba(0,0,0,0.55)'; ctx.fillRect(x,y,w,6); ctx.fillStyle=color; ctx.fillRect(x,y,Math.max(0,w*clamp(ratio,0,1)),6); }
function renderHud(snap) {
  var el=$('hudPlayers'); if(!el) return;
  var corners=['tl','tr','bl','br'];
  el.innerHTML=snap.players.map(function(p,i){
    var pct=Math.round(clamp(p.hp/p.maxHp,0,1)*100);
    var st = p.state==='dead' ? '💫 '+(p.respawnLeft||0)+' 秒後復活' : (p.lockLeft>0 ? '🔒 答題鎖定 '+(p.lockLeft)+' 秒' : '❤️ '+Math.ceil(p.hp)+'/'+p.maxHp+' 🧪'+p.potions+' ⚔️'+p.contrib.dmg);
    return '<div class="corner '+corners[i]+'"><div>'+(p.ai?'🤖 ':'')+p.profile.name+' Lv.'+p.profile.level+'</div><div class="hpbar"><i style="width:'+pct+'%"></i></div><div>'+st+'</div></div>';
  }).join('');
  var mm=Math.floor(snap.timeLeft/60), ss=('0'+(snap.timeLeft%60)).slice(-2);
  if (snap.phase==='countdown') $('hudTimer').textContent='⏱ 準備中…';
  else if (snap.boss) $('hudTimer').textContent='⏱ '+mm+':'+ss+' 👑 '+snap.boss.name+' 進度 '+(snap.boss.progress||0).toFixed(1)+'/'+(snap.boss.progressNeeded||24)+'（答對 '+(snap.teamBossCorrect||0)+' 題）';
  else $('hudTimer').textContent='⏱ '+mm+':'+ss+' ⚔️ 剩餘小怪 '+(snap.monsters||[]).length+' 隻（清完召喚魔王）';
  if (App.me) {
    var meBtn=snap.players.filter(function(p){return p.pid===App.me.pid;})[0];
    var bEl=$('btnB');
    if (bEl && meBtn) bEl.textContent='🧪 藥水×'+meBtn.potions+' (K)';
  }
  var logs=snap.log||[];
  var latestLog=logs.length?logs[logs.length-1]:'⚔️ 討伐進行中…';
  $('hudLog').textContent='📢 '+latestLog;
  /* 死亡等待畫面：倒數＋隊友戰況 */
  var ov=$('deadOverlay');
  if (ov && App.me) {
    var me=snap.players.filter(function(p){return p.pid===App.me.pid;})[0];
    if (me && me.state==='dead') {
      ov.classList.remove('hidden');
      ov.innerHTML='<div class="deadTitle">💫 你倒下了！</div><div class="deadCount">'+(me.respawnLeft||0)+' 秒後在出生點復活（50% 血量）</div>'+
        snap.players.filter(function(p){return p.pid!==me.pid;}).map(function(p){ return '<div>'+p.profile.name+'：'+(p.state==='dead'?('💫 '+(p.respawnLeft||0)+' 秒後復活'):('❤️ '+Math.ceil(p.hp)+'/'+p.maxHp))+'</div>'; }).join('')+
        (snap.boss?'<div>👑 '+snap.boss.name+' 進度 '+(snap.boss.progress||0).toFixed(1)+'/'+(snap.boss.progressNeeded||24)+'</div>':'');
    } else ov.classList.add('hidden');
  }
}
var _battleShown=null;
function renderBattle(snap) {
  var box=$('battleBox'); if(!box||!App.me) return;
  var b=snap.battles[App.me.pid];
  if (!b) { box.classList.add('hidden'); _battleShown=null; return; }
  if (_battleShown===b.id) return;
  _battleShown=b.id;
  var me=snap.players.filter(function(p){return p.pid===App.me.pid;})[0];
  var showTag = me && ((me.profile.skills||[]).indexOf('law_insight')>=0 || (me.profile.skills||[]).indexOf('preview_tag')>=0);
  var title={monster:'⚔️ 小怪戰',boss:'👑 Boss 戰',shield:'🛡️ 打破護盾',crystal:'💎 知識水晶'}[b.kind]||'答題';
  box.innerHTML='<h3>'+title+(showTag?' <span class="tag">'+zoneLabel(b.zoneId)+'</span>':'')+'</h3><p class="stem">'+b.stem+'</p>'+
    b.options.map(function(o,i){ return '<button class="opt" data-i="'+i+'">'+'①②③④'[i]+' '+o+'</button>'; }).join('')+
    '<p class="hint">答得越快傷害越高（6.5 秒內 2.2 倍）。小心：連續答錯扣血加重，第 3 次起鎖定答題 5 秒！</p>';
  box.classList.remove('hidden');
  box.querySelectorAll('.opt').forEach(function(btn){
    btn.addEventListener('click', function(){
      sendInput({answer:{battleId:b.id, text:b.options[+btn.dataset.i]}});
      box.classList.add('hidden'); _battleShown=null;
    });
  });
}
function toast(msg){ var t=$('toast'); if(t){ t.textContent=msg; t.classList.remove('hidden'); setTimeout(function(){t.classList.add('hidden');},2600); } }
function showScreen(name){
  if (name !== 'game') {
    stopRenderLoop();
    ArenaAudio.stopBgm();
  }
  var eb=$('endBtn'); if(eb) eb.classList.toggle('hidden', name!=='game');
  ['login','menu','lobby','game','result','teacher'].forEach(function(s){ var el=$('screen-'+s); if(el) el.classList.toggle('hidden', s!==name); });
}
function showLobby(){ showScreen('lobby'); $('roomCodeText').textContent=App.roomCode||''; }
function renderLobby(v) {
  var ps=Object.keys(v.players||{}).map(function(k){return v.players[k];});
  $('lobbyPlayers').innerHTML=ps.map(function(p){ return '<div class="lobby-p">'+p.name+' Lv.'+p.level+' ⚔️'+p.baseAtk+' ❤️'+p.maxHp+(p.pid===v.host?'（房主）':'')+'</div>'; }).join('')+
    '<div class="lobby-p dim">不足 4 人將由 AI 同學補位（'+ps.length+'/4）</div>';
  $('startBtn').style.display=App.isHost?'':'none';
  $('lobbySettings').textContent='題目：'+(SCOPE_LABEL[App.settings.scope]||'')+'｜讓分：'+(App.settings.handicap?('開 +'+App.settings.handicapPct+'%'):'關');
}
function onMatchDone(result) {
  ArenaAudio.stopBgm();
  if (result && result.win) ArenaAudio.playWin(); else ArenaAudio.playLose();
  showScreen('result');
  var mine=result.players.filter(function(p){return p.pid===(App.me&&App.me.pid);})[0];
  $('resultTitle').textContent=(result.win?'🏆 討伐成功！':'⏰ 討伐失敗，下次再來！')+'（本局 Boss：'+(result.bossName||'')+'）';
  var _rb=$('rematchBtn'); if(_rb) _rb.style.display=(App.mode==='local'||App.isHost)?'':'none';
  var _db=$('dissolveBtn'); if(_db) _db.style.display=(App.mode==='firebase'&&App.isHost)?'':'none';
  var _wh=$('waitHostHint'); if(_wh) _wh.style.display=(App.mode==='firebase'&&!App.isHost)?'':'none';
  $('resultTable').innerHTML='<table><tr><th>名次</th><th>同學</th><th>分數</th><th>傷害</th><th>答對</th><th>答錯</th><th>最長連錯</th><th>死亡</th><th>金幣</th><th>稱號</th></tr>'+
    result.players.map(function(p,i){ return '<tr><td>'+(i+1)+'</td><td>'+p.name+'</td><td>'+p.score+'</td><td>'+p.contrib.dmg+'</td><td>'+p.contrib.correct+'/'+p.contrib.answered+'（'+p.accuracy+'%）</td><td>'+(p.wrongCount!=null?p.wrongCount:(p.contrib.answered-p.contrib.correct))+'</td><td>'+(p.wrongStreakMax||0)+'</td><td>'+(p.deaths||0)+'</td><td>+'+p.coins+'</td><td>'+(p.titles||[]).join('、')+'</td></tr>'; }).join('')+'</table>';
  if (mine && mine.wrongQ.length) {
    $('resultWrong').innerHTML='<h3>📝 我的錯題回顧</h3>'+mine.wrongQ.map(function(w){ return '<div class="wrong"><p>'+w.stem+'</p><p>✅ 正確答案：'+w.correct+'</p><p class="dim">'+w.explanation+'</p></div>'; }).join('');
  } else $('resultWrong').innerHTML='<p>🎉 本局沒有答錯的題目！</p>';
  var _hadCape = mine && App.me && false; writeRewards(result).then(function(){ if(mine) toast('獎勵已寫回：金幣 +'+mine.coins+(result.win?'（披風為首次勝利獎勵，已有者不重複給）':'')); });
  renderTeacher();
}
function renderTeacher() {
  var el=$('teacherBody'); if(!el) return;
  if (!App.localMatches.length){ el.innerHTML='<p>尚無比賽紀錄。打完一局後這裡會顯示每位學生的答對率與常錯題。</p>'; return; }
  var wrongCount={};
  App.localMatches.forEach(function(m){ m.players.forEach(function(p){ (p.wrongQ||[]).forEach(function(w){ wrongCount[w.qid]=(wrongCount[w.qid]||0)+1; }); }); });
  var topWrong=Object.keys(wrongCount).sort(function(a,b){return wrongCount[b]-wrongCount[a];}).slice(0,5);
  el.innerHTML='<h3>比賽紀錄（'+App.localMatches.length+' 場）</h3>'+
    App.localMatches.map(function(m){ return '<div class="match"><b>第 '+(m.matchNo||1)+' 場</b> '+new Date(m.at).toLocaleString('zh-TW')+' '+(m.win?'🏆勝':'敗')+'｜Boss：'+(m.bossName||'')+'｜'+(SCOPE_LABEL[m.scope]||'')+'<br>'+m.players.map(function(p){return p.name+' 答對率 '+p.accuracy+'%（'+p.contrib.correct+'/'+p.contrib.answered+'）';}).join('；')+'</div>'; }).join('')+
    '<h3>常錯題 TOP5</h3>'+topWrong.map(function(id){ var q=(window.U3_QUESTIONS||[]).filter(function(x){return x.id===id;})[0]; return '<div class="wrong"><p>'+(q?q.stem:id)+'（錯 '+wrongCount[id]+' 次）</p></div>'; }).join('');
}

/* ---------- 登入與選單 ---------- */
function hasAnySlot(acc) {
  return !!(acc && acc.slots && ['1','2','3'].some(function(s){ return !!acc.slots[s]; }));
}
function loadCloudAccountReadOnly(normSeat, normCc) {
  var db = fbDb();
  if (!db || !normSeat) return Promise.resolve(null);
  var path = (normCc === '607')
    ? ('lingyi_607/social_u3_arpg/students/' + normSeat)
    : ('lingyi_607/social_u3_arpg/classes/' + normCc + '/students/' + normSeat);
  return db.ref(path).once('value').then(function(snap){
    var raw = snap && typeof snap.val === 'function' ? snap.val() : null;
    if (!raw || !window.U3_SAVE) return null;
    return window.U3_SAVE.normalizeSaveRecord(raw, normCc);
  }).catch(function(){ return null; });
}
function doLogin() {
  var cc=$('inClass').value.trim(), seat=$('inSeat').value.trim(), pin=$('inPin').value.trim();
  if (!cc||!seat||pin.length!==4){ toast('請輸入班級、座號與 4 位 PIN'); return; }
  if (App.testMode) { setMe(mockSlot(), cc, seat, '1'); return; }
  if (!window.U3_SAVE){ toast('存檔模組未載入'); return; }
  var normCc=window.U3_SAVE.resolveClassCode?window.U3_SAVE.resolveClassCode(cc):cc;
  var normSeat=window.U3_SAVE.normalizeSeatNo?window.U3_SAVE.normalizeSeatNo(seat):seat;
  window.U3_SAVE.loadStudentStateOnce(seat, cc).then(function(res){
    var acc=(res&&res.record!==undefined)?res.record:res;
    if (hasAnySlot(acc)) return acc;
    return loadCloudAccountReadOnly(normSeat, normCc).then(function(cloudAcc){ return cloudAcc || acc; });
  }).then(function(acc){
    if (!acc){ toast('找不到帳號，請先到主遊戲創角'); return; }
    if (acc.pinHash && acc.pinHash !== window.U3_SAVE.hashPin(normSeat, pin, normCc)){ toast('PIN 不正確'); return; }
    var slotId=['1','2','3'].filter(function(s){return acc.slots&&acc.slots[s];})[0];
    if (!slotId){ toast('尚未創角，請先到主遊戲建立角色'); return; }
    App.account=acc; setMe(acc.slots[slotId], acc.classCode, acc.seatNo, slotId);
  }).catch(function(){ toast('讀取存檔失敗，請檢查網路'); });
}
function mockSlot() {
  return { heroBuild:{heroId:'girl', stats:{pAtk:7,pHp:6,pFocus:5,pLuck:5}, buildLocked:true},
    progress:{ level:12, coins:500, equipped:{weapon:'eq_wpn_earth_god_staff',head:'eq_head_police_cap',cape:'eq_cape_police_uniform'}, inventory:[] } };
}
function setMe(slot, cc, seat, slotId) {
  App.me=buildProfileFromSlot(slot, cc, seat, slotId); App.slotId=slotId;
  $('meInfo').innerHTML='👤 '+App.me.name+' Lv.'+App.me.level+'｜⚔️ 攻擊 '+App.me.baseAtk+'｜❤️ '+App.me.maxHp+
    '<br>武器：'+((equipDef(App.me.weaponId)||{}).name||'木劍')+'（'+weaponShape(App.me).label+'）'+(App.me.policeSet?'｜👮 警察套裝':'');
  showScreen('menu');
}
function readSettings() {
  App.settings.scope=$('selScope').value;
  App.settings.handicap=$('chkHandicap').checked;
  App.settings.handicapPct=+$('selHandicapPct').value;
  App.settings.aiLevel=$('selAi').value;
  App.settings.matchSec=+$('selSec').value;
}
function bindUi() {
  $('loginBtn').addEventListener('click', doLogin);
  $('soloBtn').addEventListener('click', function(){ readSettings(); startSolo(); });
  $('createBtn').addEventListener('click', function(){ readSettings(); fbCreateRoom(); });
  $('joinBtn').addEventListener('click', function(){ var c=$('inRoom').value.trim(); if(c) fbJoinRoom(c); });
  $('startBtn').addEventListener('click', function(){ if(App.roomRef&&App.isHost){ App.settings.bossId=pickRandomBossId(); App.roomRef.update({phase:'play', matchNo:(App._curMatchNo||0)+1, settings:App.settings}); } });
  $('endBtn').addEventListener('click', function(){ if(App.isHost&&App.sim) endMatch(App.sim,false); });
  $('csvBtn').addEventListener('click', downloadCsv);
  $('teacherBtn').addEventListener('click', function(){ renderTeacher(); showScreen('teacher'); });
  var _tbTop=$('teacherBtnTop'); if(_tbTop) _tbTop.addEventListener('click', function(){ renderTeacher(); showScreen('teacher'); });
  $('backMenuBtn').addEventListener('click', function(){ showScreen('menu'); });
  $('againBtn').addEventListener('click', function(){ if(App.mode==='firebase') leaveRoom(); else { App._doneShown=false; showScreen('menu'); } });
  $('rematchBtn').addEventListener('click', function(){ rematch(); });
  $('dissolveBtn').addEventListener('click', function(){ dissolveRoom(); });
  var _lv=$('lobbyLeaveBtn'); if(_lv) _lv.addEventListener('click', function(){ if(App.isHost) dissolveRoom(); else leaveRoom(); });
  // 鍵盤（支援多鍵同時按住，放開單鍵不會誤停）
  var keysDown={};
  var keyDir={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0],w:[0,-1],W:[0,-1],s:[0,1],S:[0,1],a:[-1,0],A:[-1,0],d:[1,0],D:[1,0]};
  function flushKeyMove(){
    var vx=0, vy=0;
    Object.keys(keysDown).forEach(function(k){ if(keysDown[k]&&keyDir[k]){ vx+=keyDir[k][0]; vy+=keyDir[k][1]; } });
    var len=Math.hypot(vx,vy);
    if (len>0.01){
      vx/=len; vy/=len;
      var dir=Math.abs(vx)>=Math.abs(vy)?(vx>=0?'right':'left'):(vy>=0?'down':'up');
      sendInput({vx:vx, vy:vy, dir:dir});
    } else {
      sendInput({vx:0, vy:0, dir:null});
    }
  }
  document.addEventListener('keydown', function(e){
    ArenaAudio.unlock();
    if ($('screen-game').classList.contains('hidden')) return;
    if (keyDir[e.key]){
      if (!keysDown[e.key]){ keysDown[e.key]=true; flushKeyMove(); }
      e.preventDefault();
    }
    if (e.key===' '||e.key==='j'||e.key==='J'){ sendInput({atk:Date.now()}); e.preventDefault(); }
    if (e.key==='k'||e.key==='K'||e.key==='b'||e.key==='B'){ sendInput({potion:Date.now()}); }
  });
  document.addEventListener('keyup', function(e){
    if (keyDir[e.key]){ delete keysDown[e.key]; flushKeyMove(); }
  });
  window.addEventListener('blur', function(){ keysDown={}; sendInput({vx:0, vy:0, dir:null}); });
  // 主線同款 Switch 360° 類比搖桿
  var analogBase=$('analogBase'), analogKnob=$('analogKnob');
  var dirEls={ up:$('analogDirUp'), down:$('analogDirDown'), left:$('analogDirLeft'), right:$('analogDirRight') };
  if (analogBase && analogKnob) {
    var analogPid=null, lastVx=0, lastVy=0;
    function setKnob(dx,dy,vx,vy,dir){
      analogKnob.style.transform='translate('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px)';
      Object.keys(dirEls).forEach(function(k){ if(dirEls[k]) dirEls[k].classList.toggle('is-active', k===dir); });
      if (Math.abs(vx-lastVx)>0.05 || Math.abs(vy-lastVy)>0.05){
        lastVx=vx; lastVy=vy;
        sendInput({vx:vx, vy:vy, dir:dir});
      }
    }
    function handleAnalogMove(cx,cy){
      var r=analogBase.getBoundingClientRect();
      var dx=cx-(r.left+r.width/2), dy=cy-(r.top+r.height/2);
      var maxR=Math.max(18, r.width*0.33), dist=Math.hypot(dx,dy);
      var s=dist>maxR?maxR/dist:1;
      var vx=0, vy=0, dir=null;
      if (dist>=10){
        vx=dx/dist; vy=dy/dist;
        dir=Math.abs(vx)>=Math.abs(vy)?(vx>=0?'right':'left'):(vy>=0?'down':'up');
      }
      setKnob(dx*s, dy*s, vx, vy, dir);
    }
    analogBase.addEventListener('pointerdown', function(ev){
      ev.preventDefault(); ArenaAudio.unlock(); analogPid=ev.pointerId;
      try{ analogBase.setPointerCapture(ev.pointerId); }catch(_e){}
      handleAnalogMove(ev.clientX, ev.clientY);
    });
    analogBase.addEventListener('pointermove', function(ev){ if(analogPid===ev.pointerId) handleAnalogMove(ev.clientX, ev.clientY); });
    function endAnalog(ev){ if(analogPid!==ev.pointerId) return; analogPid=null; setKnob(0,0,0,0,null); }
    analogBase.addEventListener('pointerup', endAnalog);
    analogBase.addEventListener('pointercancel', endAnalog);
  }
  var _bgmBtn=$('arenaBgmBtn');
  if (_bgmBtn) _bgmBtn.addEventListener('click', function(){
    ArenaAudio.unlock();
    ArenaAudio.bgmEnabled = !ArenaAudio.bgmEnabled;
    _bgmBtn.textContent = ArenaAudio.bgmEnabled ? '🎵 配樂開' : '🔇 配樂關';
    if (ArenaAudio.bgmEnabled && !$('screen-game').classList.contains('hidden')) ArenaAudio.startBgm(ArenaAudio.bgmMode);
    else ArenaAudio.stopBgm();
  });
  var _sfxBtn=$('arenaSfxBtn');
  if (_sfxBtn) _sfxBtn.addEventListener('click', function(){
    ArenaAudio.unlock();
    ArenaAudio.sfxEnabled = !ArenaAudio.sfxEnabled;
    _sfxBtn.textContent = ArenaAudio.sfxEnabled ? '🔊 音效開' : '🔇 音效關';
  });
  // 觸控搖桿（相容舊版方向按鈕）
  document.querySelectorAll('[data-dir]').forEach(function(b){
    b.addEventListener('touchstart', function(e){ e.preventDefault(); sendInput({dir:b.dataset.dir}); }, {passive:false});
    b.addEventListener('mousedown', function(){ sendInput({dir:b.dataset.dir}); });
    b.addEventListener('touchend', function(){ sendInput({dir:null}); });
    b.addEventListener('mouseup', function(){ sendInput({dir:null}); });
  });
  $('btnA').addEventListener('click', function(){ ArenaAudio.unlock(); sendInput({atk:Date.now()}); });
  $('btnB').addEventListener('click', function(){ ArenaAudio.unlock(); sendInput({potion:Date.now()}); });
}
/* ---------- 啟動 ---------- */
document.addEventListener('DOMContentLoaded', function(){
  App.testMode=/[?&]test=1/.test(location.search);
  if (window.U3_SAVE){ $('inClass').value=window.U3_SAVE.getLastClass()||'607'; $('inSeat').value=window.U3_SAVE.getLastSeat()||''; }
  bindUi(); showScreen('login');
  if (App.testMode) { $('inSeat').value='99'; $('inPin').value='1234'; }
});
/* 測試鉤子（本地自動化測試用，不影響正式遊玩） */
window.__ARENA_TEST__={
  App:App, createSim:createSim, simTick:simTick, snapshot:snapshot, buildProfileFromSlot:buildProfileFromSlot,
  settleDuel:settleDuel, handicapBonus:handicapBonus, attackTiles:attackTiles, weaponShape:weaponShape,
  tileAt:tileAt, mockSlot:mockSlot, startLocalMatch:startLocalMatch, buildCsv:buildCsv, writeRewards:writeRewards,
  resolveBattle:resolveBattle, endMatch:endMatch, setMe:setMe,
  questionPool:questionPool, makeDeck:makeDeck, drawQuestion:drawQuestion, bossPool:bossPool, pickRandomBossId:pickRandomBossId, spawnBoss:spawnBoss, rematch:rematch, saveMatchRecord:saveMatchRecord, SCOPE_LABEL:SCOPE_LABEL,
  startBattle:startBattle, playerAttack:playerAttack, bossDef:bossDef,
  wrongDamageFor:wrongDamageFor, wrongAnswerDamage:wrongAnswerDamage, streakMul:streakMul, damagePlayer:damagePlayer,
  RESPAWN_MS:RESPAWN_MS, BOSS_PROGRESS_NEEDED:BOSS_PROGRESS_NEEDED, BOSS_REF_DMG:BOSS_REF_DMG
};
})();
