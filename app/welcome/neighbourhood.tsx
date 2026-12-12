"use client"

import { useState } from "react"
import { MapPin, Zap, PaintRoller, Droplets, ArrowUpRight } from "lucide-react"
import Link from "next/link"
import s from "./neighbourhood.module.css"

const examples = [
  { trade: "Electrical", icon: Zap, city: "Burnaby", score: 94, x: 62, y: 28, ask: "Can anyone recommend an electrician to install an EV charger in our garage this week?", reply: "I work in Burnaby. What model of charger did you have in mind?" },
  { trade: "Painting", icon: PaintRoller, city: "Vancouver", score: 91, x: 26, y: 43, ask: "Looking for a painter for a two-bedroom condo before we move in next Friday. Any recommendations?", reply: "I paint condos in Vancouver. Are you looking to include ceilings and trim?" },
  { trade: "Plumbing", icon: Droplets, city: "New Westminster", score: 97, x: 81, y: 59, ask: "Our kitchen sink is leaking again. Does anyone know a local plumber who can come out today?", reply: "I’m nearby. Could you send a photo of the leak so I can see what’s involved?" },
]

export function Neighbourhood() {
  const [active, setActive] = useState(0)
  const lead = examples[active]
  return <div className={s.demo}>
    <div className={s.map}>
      <svg aria-hidden="true" viewBox="0 0 520 260" preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id="blocks" width="62" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(-14)">
            <path d="M0 0H62V40H0ZM0 20H62M31 0V40" fill="none" stroke="#34507a" strokeWidth="1.1"/>
          </pattern>
        </defs>
        <rect width="520" height="260" fill="#142c51"/>
        <path fill="#144956" d="M0 0h125l-9 44-78 20-38-12ZM340 0h180v84l-93-10-20-27-62 14ZM179 157l55-14 18 59-56 13Z"/>
        <rect width="520" height="260" fill="url(#blocks)"/>
        <path d="M-10 63Q87 104 155 44T342 13L380 -25M114 46L78 -13M302 280Q395 211 490 222L550 186" fill="none" stroke="#071932" strokeWidth="33"/>
        <path d="M-7 193L190 143Q230 137 244 105L289 -15M-5 123L84 100 132 145 260 181 540 112M30 260L80 205 55 105M211 263L201 182 354 99 520 59M462 255L409 60 381 3" stroke="#476591" strokeWidth="3" fill="none"/>
        <path d="M-10 234L135 198 252 119 375 88 520 115" fill="none" stroke="#398fff" strokeWidth="2" strokeDasharray="5 5"/>
      </svg>
      <span className={s.label}>Example map</span>
      {examples.map(({city, x, y, icon: Icon}, i) => <button key={city} type="button" style={{left:x+"%",top:y+"%"}} onClick={()=>setActive(i)} aria-label={"Show " + city + " example"} aria-pressed={i===active}><Icon size={17}/></button>)}
    </div>
    <div className={s.paper}>
      <div className={s.tabs}>{examples.map(({trade}, i) => <button key={trade} type="button" aria-pressed={active===i} onClick={()=>setActive(i)}>{trade}</button>)}</div>
      <div aria-live="polite"><div key={active} className={s.detail}>
        <div className="flex items-center justify-between gap-2 text-sm font-semibold"><span className="flex items-center gap-1"><MapPin size={15}/>{lead.city}</span><span className={s.score}>{lead.score}/100 match</span></div>
        <p className="my-4 text-[17px] leading-snug font-medium">“{lead.ask}”</p>
        <p className="text-xs font-bold text-blue-700">Suggested reply</p>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">{lead.reply}</p>
      </div></div>
      <Link className="mt-5 flex items-center gap-1 border-t border-slate-200 pt-4 text-sm font-semibold text-blue-700 hover:underline" href="/scan">Find real requests in my area <ArrowUpRight size={16}/></Link>
    </div>
  </div>
}
