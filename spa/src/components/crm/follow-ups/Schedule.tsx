import React, {useLayoutEffect,useState,useRef} from "react";
import { FiCalendar,FiChevronLeft,FiChevronRight,FiChevronDown } from "react-icons/fi";
import { india } from "../../../utils/lib/crm/today";
import s from "./reminders.module.css";

function Calendar({date,onChoose}:{date:string;onChoose:(day:string)=>void}) {
 const today=india(new Date()).startOf("day");
 const [month,setMonth]=useState(()=>india(date||new Date()).startOf("month"));
 return <div className={s.calendar}>
 <div><strong>{month.format("MMMM YYYY")}</strong>
 <button type="button" disabled={month.isSameOrBefore(today,"month")} aria-label="Previous month" onClick={()=>setMonth(month.clone().subtract(1,"month"))}><FiChevronLeft/></button>
 <button type="button" aria-label="Next month" onClick={()=>setMonth(month.clone().add(1,"month"))}><FiChevronRight/></button></div>
 {"SMTWTFS".split("").map((day,i)=><small key={i}>{day}</small>)}
 {Array.from({length:month.daysInMonth()},(_,i)=>{
 const day=month.clone().date(i+1);
 const value=day.format("YYYY-MM-DD");
 return <button type="button" key={value} style={i?undefined:{gridColumnStart:month.day()+1}}
 aria-current={day.isSame(today)?"date":undefined} aria-pressed={value===date} aria-label={day.format("dddd, D MMMM YYYY")}
 disabled={day.isBefore(today)} onClick={()=>onChoose(value)}><span>{i+1}</span></button>
 })}
 </div>
}

const hours=Array.from({length:12},(_,i)=>String(i+1));
const minutes=Array.from({length:60},(_,i)=>String(i).padStart(2,"0"));
const periods=["AM","PM"];
const line=39;
function Wheel({label,values,value,onChange}:{label:string;values:string[];value:string;onChange:(v:string)=>void}){
 const index=values.indexOf(value);
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{if(ref.current)ref.current.scrollTop=index*line},[]); // initial centering only
 function choose(i:number){
   const next=Math.max(0,Math.min(values.length-1,i));
   ref.current!.scrollTop=next*line;
   onChange(values[next]);
 }
 return <div ref={ref} className={s.wheel} role="spinbutton" tabIndex={0} aria-label={label}
 aria-valuemin={label==="Hour"?1:0} aria-valuemax={values.length-(label==="Hour"?0:1)}
 aria-valuenow={label==="Hour"?index+1:index} aria-valuetext={value}
 onKeyDown={e=>{
 const next=({ArrowUp:index-1,ArrowDown:index+1,Home:0,End:values.length-1} as Record<string,number>)[e.key];
 if(next!==undefined){e.preventDefault();choose(next)}
 }}
 onScroll={e=>{const i=Math.round(e.currentTarget.scrollTop/line);if(values[i] && i!==index)onChange(values[i])}}>
 {values.map((v,i)=><span key={v} aria-hidden data-selected={index===i} onClick={()=>choose(i)}>{v}</span>)}
 </div>
}

export function Schedule({date,time,onChange,onPicking}:{date:string;time:string;onChange:(date:string,time:string)=>void;onPicking:(open:boolean)=>void}){
 const [panel,setPanel]=useState<"date"|"time">();
 const timeButton=useRef<HTMLButtonElement>(null);
 const [h,m]=(time||"10:00").split(":").map(Number);
 const hour=h%12||12;
 const pm=h>=12;
 const update=(n:number,mins:number,afternoon:boolean)=>onChange(date,String(n%12+(afternoon?12:0)).padStart(2,"0")+":"+String(mins).padStart(2,"0"));
 function show(next?: "date"|"time"){
   setPanel(next);onPicking(next==="time");
   if(next==="time"&&!time)onChange(date,"10:00");
 }
 return <>
 <div className={s.schedule}>
 <button type="button" aria-expanded={panel==="date"} aria-label={date?"Choose date, "+india(date).format("D MMM YYYY"):"Choose date"} onClick={()=>show(panel==="date"?undefined:"date")}><FiCalendar/>{date?india(date).format("ddd, D MMM"):"Choose date"}</button>
 <button ref={timeButton} type="button" aria-expanded={panel==="time"} aria-label={time?"Choose time, "+time:"Choose time"} onClick={()=>show(panel==="time"?undefined:"time")}><span>{time?hour+":"+String(m).padStart(2,"0")+(pm?" pm":" am"):"Choose time"}</span><FiChevronDown/></button>
 </div>
 {panel==="date"&&<Calendar date={date} onChoose={d=>onChange(d,time||"10:00")}/>}
 {panel==="time"&&<>
 <div className={s.done}>{date?india(date).format("dddd, D MMMM"):"Time (IST)"}<button type="button" onClick={()=>{show();timeButton.current?.focus()}}>Done</button></div>
 <div className={s.wheels}>
 <Wheel label="Hour" values={hours} value={String(hour)} onChange={v=>update(+v,m,pm)}/>
 <Wheel label="Minute" values={minutes} value={String(m).padStart(2,"0")} onChange={v=>update(hour,+v,pm)}/>
 <Wheel label="AM or PM" values={periods} value={pm?"PM":"AM"} onChange={v=>update(hour,m,v==="PM")}/>
 </div></>}
 </>
}
