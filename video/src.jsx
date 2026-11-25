import React from "react";
import {AbsoluteFill,Audio,Composition,Img,Sequence,interpolate,registerRoot,staticFile,useCurrentFrame} from "remotion";
import scenes from "./timing.json";

const lime="#b7ff36";
const illustrated={6:["Amount","0.001 BNB","Network","BNB Smart Chain","Confirm and send BNB"],7:["Status","Sent successfully","Receipt","BNB Smart Chain","View receipt on BscScan"],11:["Find a friend","Wallet address or Agent ID","Conversation","Waiting for acceptance","Send friend request"],12:["Private request","0.001 BNB","Delivery","Direct wallet transfer","Review in Wallet Helper"]};
function Clip({scene,index}){
 const tick=useCurrentFrame();
 const zoom=interpolate(tick,[0,36,scene.duration-38,scene.duration-1],[1,1.14,1.14,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
 const focus=tick>=28 && tick<scene.duration-30;
 const start=(pi)=>8+scene.parts.slice(0,pi).reduce((n,p)=>n+p.duration,0);
 const part=scene.parts.findLast((_,pi)=>tick>=start(pi))||scene.parts[0];
 const seconds=(tick-start(scene.parts.indexOf(part)))/24;
 const words=part.line.split(" ");
 const count=Math.max(1,Math.ceil(words.length/9));
 const portion=Math.min(count-1,Math.max(0,Math.floor((seconds*24/(part.duration-12))*count)));
 const caption=words.slice(portion*9,portion*9+9).join(" ");
 const cards=illustrated[index];
 return <AbsoluteFill style={{background:"#101110",color:"#f3f5ed",fontFamily:"Arial, sans-serif"}}>
  <div style={{position:"absolute",left:42,top:24,right:42,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
   <b style={{fontSize:26,color:lime,letterSpacing:2}}>REEP</b>
   <span style={{fontSize:17,color:"#d0d5c7"}}>BNB SMART CHAIN MAINNET · {String(index+1).padStart(2,"0")} / {scenes.length}</span>
  </div>
  <div style={{position:"absolute",top:67,left:42,fontWeight:800,fontSize:39}}>{scene.title}</div>
  <div style={{position:"absolute",top:123,left:43,right:43,height:485,overflow:"hidden",border:"1px solid #4b5540",borderRadius:14,background:"#191d17"}}>
   <Img src={staticFile((focus?"screen-":"wide-")+index+".png")} style={{width:"100%",height:"100%",objectFit:"contain",transform:"scale("+zoom+")",transformOrigin:"50% 52%"}}/>
   {cards && focus && <div style={{position:"absolute",right:28,bottom:30,width:370,padding:24,border:"2px solid "+lime,borderRadius:14,background:"#171b15",boxShadow:"0 12px 26px #0009"}}>
    <div style={{fontSize:16,color:lime,marginBottom:16}}>ILLUSTRATED STEP</div>
    <div style={{color:"#acb5a3",fontSize:16}}>{cards[0]}</div><b style={{fontSize:27}}>{cards[1]}</b>
    <div style={{color:"#acb5a3",fontSize:16,marginTop:15}}>{cards[2]}</div><div style={{fontSize:20,marginBottom:17}}>{cards[3]}</div>
    <div style={{background:lime,color:"#141713",padding:"10px 13px",borderRadius:7,fontWeight:800,fontSize:19}}>{cards[4]}</div>
   </div>}
  </div>
  <div style={{position:"absolute",top:618,left:44,color:lime,fontSize:19,fontWeight:700}}>{scene.action}</div>
  <div style={{position:"absolute",top:655,left:42,right:42,padding:"9px 14px",background:"#20231e",borderRadius:8,textAlign:"center",fontSize:21,fontWeight:600}}>{caption}</div>
  {scene.parts.map((p,i)=><Sequence key={p.audio} from={start(i)} durationInFrames={p.duration}><Audio src={staticFile(p.audio)}/></Sequence>)}
 </AbsoluteFill>;
}
function Walkthrough(){
 return <>{scenes.map((scene,index)=><Sequence key={index} from={scenes.slice(0,index).reduce((n,s)=>n+s.duration,0)} durationInFrames={scene.duration}><Clip scene={scene} index={index}/></Sequence>)}</>;
}
const Root=()=> <Composition id="REEP" component={Walkthrough} height={720} width={1280} fps={24} durationInFrames={scenes.reduce((n,s)=>n+s.duration,0)}/>;
registerRoot(Root);
