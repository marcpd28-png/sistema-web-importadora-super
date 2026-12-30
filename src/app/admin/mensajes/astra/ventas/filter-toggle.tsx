"use client";

import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import s from "./sales.module.css";

export function FilterToggle({ active }: { active: boolean }) {
  const [open, setOpen] = useState(false);
  return <button type="button" className={s.toggle} aria-controls="ventas-filtros"
    aria-expanded={open} onClick={() => setOpen(!open)}>
    <SlidersHorizontal size={16} aria-hidden />
    {active ? "Filtros activos" : "Buscar y filtrar"}
    <ChevronDown size={16} aria-hidden />
  </button>;
}
