import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Activity, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';

/**
 * Closing scene of Operation Kill Chain: after the botnet flood alarm, Aikido
 * Security detects the traffic flood, blocks it and the vault network recovers.
 * The dashboard "screenshot" is pre-rendered offline by `npm run art:aikido`;
 * the headline lives in HTML so it never depends on the image model's text.
 */

const SHOT_CANDIDATES = ['/world/aikido-recovery.webp', '/world/aikido-recovery.jpg', '/world/aikido-recovery.png'];

const TIMELINE = [
  { at: '00:00.8', text: 'Traffic anomaly detected on the vault network' },
  { at: '00:01.4', text: '1,204 bot nodes fingerprinted and blocked' },
  { at: '00:02.1', text: 'Rate limiting applied, failsafe F-S-7 restored' },
  { at: '00:03.0', text: 'Services recovered, no customer impact' },
];

export const AikidoRecovery: React.FC<{ onFinish: () => void; onReview: () => void }> = ({ onFinish, onReview }) => {
  const [shot, setShot] = useState(0);
  const src = SHOT_CANDIDATES[shot];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.9 }}
      className="relative overflow-hidden rounded-2xl border-2 border-emerald-500/40 bg-[#0d1424] p-5 sm:p-6"
    >
      {/* calm breathing glow */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -inset-20"
        style={{ background: 'radial-gradient(60% 50% at 50% 0%, rgba(52,211,153,0.18), transparent 70%)' }}
        animate={{ opacity: [0.6, 1, 0.6] }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
      />

      <div className="relative">
        <motion.div
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.3, duration: 0.6 }}
          className="flex flex-wrap items-center gap-3"
        >
          <span className="grid h-10 w-10 place-items-center rounded-xl border-2 border-slate-950 bg-emerald-400 text-slate-950 shadow-[0_4px_0_#0F172A]">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300">All clear</p>
            <h3 className="font-display text-2xl font-extrabold text-white">Aikido stopped the flood</h3>
          </div>
        </motion.div>
        <p className="mt-2 max-w-2xl text-xs text-slate-300">
          The botnet flood never reached customers. Aikido spotted the abnormal traffic, blocked the hijacked machines,
          rate-limited the vault network and brought every service back online.
        </p>

        {/* dashboard screenshot in a browser frame */}
        <motion.div
          initial={{ scale: 0.97, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.5, duration: 0.8, ease: 'easeOut' }}
          className="mt-4 overflow-hidden rounded-xl border-2 border-slate-700 bg-slate-900 shadow-[0_20px_60px_-20px_rgba(52,211,153,0.35)]"
        >
          <div className="flex items-center gap-1.5 border-b border-slate-700 bg-slate-800/80 px-3 py-2">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
            <span className="ml-3 truncate rounded-md bg-slate-900/70 px-2 py-0.5 font-mono-tabular text-[10px] text-slate-400">
              app.aikido.dev · Meridian Trust · incident resolved
            </span>
          </div>
          <div className="relative aspect-video overflow-hidden bg-slate-950">
            {src ? (
              <motion.img
                src={src}
                alt="Aikido Security dashboard showing the traffic flood blocked and services recovered"
                className="h-full w-full object-cover"
                initial={{ scale: 1.06 }}
                animate={{ scale: 1 }}
                transition={{ duration: 8, ease: 'easeOut' }}
                onError={() => setShot((s) => s + 1)}
              />
            ) : (
              <div className="grid h-full place-items-center text-sm text-slate-400">
                <span className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-400" /> Traffic back to normal
                </span>
              </div>
            )}
          </div>
        </motion.div>

        {/* response timeline */}
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {TIMELINE.map((t, i) => (
            <motion.div
              key={t.at}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 1.1 + i * 0.35 }}
              className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2"
            >
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <p className="text-[11px] text-slate-200">
                <span className="font-mono-tabular text-emerald-300">{t.at}</span> · {t.text}
              </p>
            </motion.div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={onReview}
            className="text-xs font-bold text-slate-300 underline-offset-4 hover:text-white hover:underline"
          >
            Review the kill chain
          </button>
          <button
            type="button"
            onClick={onFinish}
            className="comic-btn flex items-center gap-2 rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-emerald-300"
          >
            Finish <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </motion.div>
  );
};
