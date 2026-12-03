import fs from'node:fs';
const{MAKEFUN_INPUT_DIR:I='/input',MAKEFUN_OUTPUT_DIR:O='/output'}=process.env;
const Z='#VALUE!|#DIV/0!|#REF!|#NAME?|#N/A|#NUM!|#CIRC!'.split('|'),E=c=>({e:Z[c]}),X=v=>v&&v.e;
function W(t){let c=[];for(let l of t.split('\n')){if(!l)continue;let b=l.indexOf('\t'),h=l.slice(0,b),q=R(h);c.push({f:h,c:q[0],r:q[1],t:l.slice(b+1)})}return c}
function K(s){return s[0]==="'"?s.slice(1):s==='TRUE'?true:s==='FALSE'?false:s==+s?+s:s}
const T=/\s*(?:(\d+(?:\.\d+)?)|"((?:[^"]|"")*)"|([A-Z][1-9]\d{0,2}(?::[A-Z][1-9]\d{0,2})?)(?![A-Za-z0-9_.(])|([A-Za-z_][A-Za-z0-9_]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
function L(s){s=s.replaceAll('$','').trimEnd();let o=[],i=0;while(i<s.length){T.lastIndex=i;let m=T.exec(s);if(!m)throw 0;i=T.lastIndex;o.push(m[1]!==undefined?[0,+m[1]]:m[2]!==undefined?[1,m[2]]:m[3]!==undefined?[2,m[3]]:m[4]!==undefined?[3,m[4].toUpperCase()]:[4,m[5]])}return o}
function R(s){return[s.charCodeAt(0)-64,+s.slice(1)]}
const PR={'=':1,'<>':1,'<':1,'>':1,'<=':1,'>=':1,'&':2,'+':3,'-':3,'*':4,'/':4,'^':5};
function P(s){
let T=L(s),i=0;
let io=v=>T[i]?.[0]===4&&T[i][1]===v;
let et=v=>{if(!io(v))throw 0;i++};
function N(){
let k=T[i++];
if(!k)throw 0;
if(k[0]===0||k[0]===1)return k[1];
if(k[0]===2){let p=k[1].split(':');if(p.length===1){let c=R(p[0]);return[0,c[0],c[1],c[0],c[1]]}let a=R(p[0]),b=R(p[1]);return[1,a[0],a[1],b[0],b[1]]}
if(k[0]===3){
if(io('(')){i++;let A=[];if(!io(')')){A.push(Y(1));while(io(',')){i++;A.push(Y(1))}}et(')');return[5,k[1],A]}
return k[1]==='TRUE'?true:k[1]==='FALSE'?false:E(3);
}
if(k[0]===4){if(k[1]==='('){let a=Y(1);et(')');return a}if(k[1]==='-'||k[1]==='+')return[3,k[1],N()]}
throw 0;
}
function Y(p){
let a=N();
while(1){let k=T[i];if(k?.[0]!==4)break;let o=k[1];if(o==='%'){i++;a=[4,a];continue}let q=PR[o]||0;if(q<p)break;i++;a=[2,o,a,Y(q+1)]}
return a;
}
let y=Y(1);
if(T[i])throw 0;
return y;
}
function G(n,S,R){
if(!n||typeof n!=='object'||n.e)return;
if(n[0]===0)return S.push(n);
if(n[0]===1)return R.push(n);
for(let x of n)G(x,S,R);
}
function S(cs){
let M={};
let Fs=[];
for(let x of cs){
let f=x.t[0]==='=',a=null;
if(f){try{a=P(x.t.slice(1))}catch{a=E(0)}}
let y={...x,F:f,a:a,v:K(x.t)};M[x.r*32+x.c]=y;if(f)Fs.push(y);
}
for(let f of Fs){
let s=[],q=[];G(f.a,s,q);let o=[];
for(let n of s){let g=M[n[2]*32+n[1]];if(g&&g.F)o.push(g)}
for(let n of q)for(let g of Fs)if(g.c>=n[1]&&g.c<=n[3]&&g.r>=n[2]&&g.r<=n[4])o.push(g);
f.dp=o;
}
for(let s of Fs){let seen=new Set([s]),st=[s];while(st.length){let c=st.pop();for(let w of c.dp){if(w===s){s.ci=true;st=[];break}if(!seen.has(w)){seen.add(w);st.push(w)}}}}
let fN=x=>isFinite(x)?x:E(5);
function Rd(c,r){
let x=M[r*32+c];
if(!x||!x.F)return x?x.v:null;
if(x.ci)return E(6);
if(!x.d){x.d=true;let v;try{v=V(x.a)}catch(e){v=e}x.v=v===null?0:v}
return x.v;
}
const Nn=/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%?)\s*$/;
function cv(v,m){
if(X(v))throw v;
if(m===0){if(typeof v==='number')return v;if(v===null)return 0;if(typeof v==='boolean')return v?1:0;let q=Nn.exec(v);if(!q)throw E(0);return q[2]==='%'?+q[1]/100:+q[1]}
if(m===1){if(typeof v==='string')return v;if(v===null)return '';if(typeof v==='boolean')return v?'TRUE':'FALSE';return v===0?'0':String(Number(v.toPrecision(15)))}
if(typeof v==='boolean')return v;if(v===null)return false;if(typeof v==='number')return v!==0;let u=v.toUpperCase();if(u==='TRUE')return true;if(u==='FALSE')return false;throw E(0)
}
let rk=v=>typeof v==='number'?0:typeof v==='string'?1:2;
function cp(a,b){if(a===null)a=[0,'',false][rk(b)];if(b===null)b=[0,'',false][rk(a)];let x=rk(a),y=rk(b);if(x!==y)return x<y?-1:1;if(x===1){a=a.toLowerCase();b=b.toLowerCase()}return(a>b)-(a<b)}
let rN=n=>Array.isArray(n)&&n[0]<2?n.slice(1):null;
let cI=q=>{let o=[];for(let r=q[1];r<=q[3];r++)for(let c=q[0];c<=q[2];c++)o.push(Rd(c,r));return o};
function lK(v,L,t){let k=-1;for(let i=0;i<L.length;i++){let u=L[i];if(u===null||v===null||X(u)||X(v)||rk(u)!==rk(v))continue;let c=cp(u,v);if(t===0){if(c===0)return i}else if(t===1?c<=0:c>=0)k=i;else break}return k}
let gN=a=>cv(V(a),0)|0;
function ag(a,o){let x=[];for(let g of a){let q=rN(g);if(q){for(let v of cI(q)){if(X(v))throw v;if(typeof v==='number')x.push(v)}continue}x.push(cv(V(g),0))}if(!x.length)return o===1?E(1):0;let m=o<2?0:x[0];for(let n of x){if(o<2)m+=n;else if(o===2?n<m:n>m)m=n}return o===1?fN(m/x.length):fN(m)}
function sT(a,r){let t=cv(V(a[0]),1);let n=a.length===2?gN(a[1]):1;if(n<0)return E(0);if(n===0)return '';return r?t.slice(0,n):t.slice(-n)}
function dP(a,k){let n=gN(a[0]);if(n<61||n>2958465)return E(5);let d=new Date((n-25569)*864e5);return[d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate()][k]}
const F={
SUM:a=>ag(a,0),AVERAGE:a=>ag(a,1),MIN:a=>ag(a,2),MAX:a=>ag(a,3),
COUNT(a){let n=0;for(let g of a){let q=rN(g);if(q){for(let v of cI(q))if(typeof v==='number')n++;continue}let v;try{v=V(g)}catch{v=null}if(typeof v==='number')n++;else if(typeof v==='boolean')n++;else if(typeof v==='string'&&Nn.test(v))n++}return n},
IF(a){let c=cv(V(a[0]),2);return c?V(a[1]):a.length===3?V(a[2]):false},
VLOOKUP(a){let v=V(a[0]);if(X(v))return v;if(v===null)return E(4);let q=rN(a[1]);if(!q)return E(0);let c=gN(a[2]);let p=a.length===4?cv(V(a[3]),2):true;if(c<1)return E(0);if(c>q[2]-q[0]+1)return E(2);let k=lK(v,cI([q[0],q[1],q[0],q[3]]),p?1:0);if(k<0)return E(4);return Rd(q[0]+c-1,q[1]+k)},
INDEX(a){let q=rN(a[0]);if(!q)return E(0);let r=gN(a[1]);let c=1;if(a.length===3){c=gN(a[2])}else if(q[1]===q[3]&&q[2]>q[0]){c=r;r=1}if(r<1||c<1)return E(0);if(r>q[3]-q[1]+1||c>q[2]-q[0]+1)return E(2);return Rd(q[0]+c-1,q[1]+r-1)},
MATCH(a){let v=V(a[0]);if(X(v))return v;if(v===null)return E(4);let q=rN(a[1]);if(!q)return E(0);let t=a.length===3?Math.sign(gN(a[2])):1;if(q[1]!==q[3]&&q[0]!==q[2])return E(4);let k=lK(v,cI(q),t);return k<0?E(4):k+1},
CONCAT(a){let s='';for(let g of a){let q=rN(g),z=q?cI(q):[V(g)];for(let v of z)s+=cv(v,1)}return s},
LEFT:a=>sT(a,1),RIGHT:a=>sT(a,0),
LEN:a=>cv(V(a[0]),1).length,
DATE(a){let y=gN(a[0]),m=gN(a[1]),d=gN(a[2]);if(y<1900||y>9999)return E(5);let s=Date.UTC(y,m-1,d)/864e5+25569;return s<61||s>2958465?E(5):s},
YEAR:a=>dP(a,0),MONTH:a=>dP(a,1),DAY:a=>dP(a,2),
};
const AR={IF:35,VLOOKUP:52,INDEX:35,MATCH:35,LEFT:18,RIGHT:18,LEN:17,DATE:51,YEAR:17,MONTH:17,DAY:17};
function V(n){if(n===null||typeof n!=='object'||n.e)return n;if(n[0]<2)return n[0]===0?Rd(n[1],n[2]):E(0);if(n[0]===2)return B(n[1],V(n[2]),V(n[3]));if(n[0]===3)return n[1]==='+'?V(n[2]):fN(-cv(V(n[2]),0));if(n[0]===4)return fN(cv(V(n[1]),0)/100);let f=F[n[1]];if(!f)return E(3);let A=n[2],ar=AR[n[1]];if(ar&&(A.length<(ar>>4)||A.length>(ar&15)))return E(0);return f(A)}
function B(o,a,b){if(X(a))return a;if(X(b))return b;if(o==='&')return cv(a,1)+cv(b,1);if(o[0]>='<'&&o[0]<='>'){let c=cp(a,b);return o==='='?c===0:o==='<>'?c!==0:o==='<'?c<0:o==='>'?c>0:o==='<='?c<=0:c>=0}let x=cv(a,0),y=cv(b,0);if(o==='+')return fN(x+y);if(o==='-')return fN(x-y);if(o==='*')return fN(x*y);if(o==='/')return y===0?E(1):fN(x/y);if(o==='^')return x===0?(y===0?E(5):y<0?E(1):0):fN(Math.pow(x,y))}
let fV=v=>X(v)?v.e:v===null?'0':typeof v==='boolean'?(v?'TRUE':'FALSE'):JSON.stringify(v);
let s='';for(let x of Fs)s+=x.f+'\t'+fV(Rd(x.c,x.r))+'\n';return s;
}
for(let id of fs.readdirSync(I)){let o=O+'/'+id,v='';try{v=S(W(fs.readFileSync(I+'/'+id+'/workbook.txt','utf8')))}catch{}fs.mkdirSync(o,{recursive:true});fs.writeFileSync(o+'/values.txt',v)}
