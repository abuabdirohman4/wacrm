'use client'

import { useState } from 'react'

export interface FeatureTab {
  label: string
  title: string
  text: string
  image: string
  alt: string
}

export function FeatureTabs({ tabs }: { tabs: FeatureTab[] }) {
  const [active, setActive] = useState(0)
  const tab = tabs[active]
  return (
    <div>
      <div role="tablist" className="mb-6 flex flex-wrap gap-2">
        {tabs.map((t, i) => (
          <button
            key={t.label}
            role="tab"
            aria-selected={i === active}
            onClick={() => setActive(i)}
            className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
              i === active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="grid items-center gap-8 md:grid-cols-[0.8fr_1.2fr]">
        <div>
          <h3 className="text-2xl font-bold tracking-tight">{tab.title}</h3>
          <p className="mt-3 text-lg text-muted-foreground">{tab.text}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={tab.image}
          alt={tab.alt}
          width={1280}
          height={800}
          loading="lazy"
          className="w-full rounded-2xl border border-border shadow-xl"
        />
      </div>
    </div>
  )
}
