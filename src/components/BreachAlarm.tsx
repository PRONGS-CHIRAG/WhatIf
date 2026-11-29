import React, { useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, Radio } from 'lucide-react';

/**
 * Full-screen "hacking emergency" overlay shown after the botnet DDoS beat lands.
 *
 * Layers (bottom → top):
 *   1. red wash (flat tint + pulsing overlay-blended tint)
 *   2. heavy pulsing red vignette from every edge
 *   3. rotating conic-gradient emergency beacons (4 corners + 4 edge midpoints)
 *   4. alternating red light bars on all four edges
 *   5. scanlines + a drifting glitch band
 *   6. center hazard-striped alert banner with a scrolling fake traffic log
 *
 * Seizure safety: every full-screen luminance pulse has a period >= 700 ms
 * (well under 3 flashes/s). Rotating beams are local, not full-field flashes.
 * Under prefers-reduced-motion: no rotation, no shake, no log scroll; a single
 * slow steady pulse.
 */

const RED = '#ff1a1a';
const DEEP = 'rgba(120, 0, 0, 0.92)';

type BeaconSpot = {
  id: string;
  left: string;
  top: string;
  /** rotation direction */
  dir: 1 | -1;
  /** seconds per revolution */
  speed: number;
  /** starting angle so beams don't all sync up */
  phase: number;
};

const BEACONS: BeaconSpot[] = [
  { id: 'tl', left: '0%', top: '0%', dir: 1, speed: 1.6, phase: 0 },
  { id: 'tr', left: '100%', top: '0%', dir: -1, speed: 1.5, phase: 90 },
  { id: 'br', left: '100%', top: '100%', dir: 1, speed: 1.7, phase: 180 },
  { id: 'bl', left: '0%', top: '100%', dir: -1, speed: 1.55, phase: 270 },
  { id: 't', left: '50%', top: '0%', dir: -1, speed: 2.1, phase: 45 },
  { id: 'r', left: '100%', top: '50%', dir: 1, speed: 2.0, phase: 135 },
  { id: 'b', left: '50%', top: '100%', dir: 1, speed: 2.2, phase: 225 },
  { id: 'l', left: '0%', top: '50%', dir: -1, speed: 1.9, phase: 315 },
];

const LOG_LINES = [
  'SYN flood 48.2 Gbps · 1,204 bot nodes · failsafe F-S-7 OFFLINE',
  'UDP amplification 31.7 Gbps · src 203.0.113.0/24 · vault-gw-01 DEGRADED',
  'HTTP GET storm 2.1M req/s · /auth/login · WAF queue saturated',
  'botnet C2 handshake · node #0882 "smart-kettle" · ACK',
  'core-switch CPU 99% · BGP session flapping · rerouting FAILED',
  'vault-net heartbeat LOST · seq 4471 · retry 3/3',
  'ICMP flood 9.4 Gbps · 612 IoT cams · ingress filter BYPASSED',
  'failsafe F-S-7 watchdog TIMEOUT · manual override REQUIRED',
  'DNS reflection 12.9 Gbps · resolver pool exhausted',
  'SOC pager escalation · on-call: NO RESPONSE',
  'session table 100% · new connections DROPPED',
  'romance-ops payload · ssh key accepted · lateral move → vault-net',
];

const Beacon: React.FC<{ spot: BeaconSpot; reduced: boolean }> = ({ spot, reduced }) => {
  // A big square centered on the spot; its conic gradient paints two opposed beams.
  const beam = `conic-gradient(from 0deg,
    rgba(255,40,40,0.0) 0deg,
    rgba(255,40,40,0.55) 8deg,
    rgba(255,90,90,0.75) 14deg,
    rgba(255,40,40,0.55) 20deg,
    rgba(255,40,40,0.0) 34deg,
    rgba(255,40,40,0.0) 180deg,
    rgba(255,40,40,0.55) 188deg,
    rgba(255,90,90,0.75) 194deg,
    rgba(255,40,40,0.55) 200deg,
    rgba(255,40,40,0.0) 214deg,
    rgba(255,40,40,0.0) 360deg)`;

  return (
    <div
      className="absolute"
      style={{ left: spot.left, top: spot.top, width: 0, height: 0 }}
    >
      <motion.div
        className="absolute"
        style={{
          width: '170vmax',
          height: '170vmax',
          left: '-85vmax',
          top: '-85vmax',
          background: beam,
          mixBlendMode: 'screen',
          borderRadius: '50%',
          // fade the beam out with distance from the bulb
          maskImage: 'radial-gradient(circle, black 0%, rgba(0,0,0,0.6) 30%, transparent 62%)',
          WebkitMaskImage: 'radial-gradient(circle, black 0%, rgba(0,0,0,0.6) 30%, transparent 62%)',
          opacity: reduced ? 0.35 : 0.9,
        }}
        initial={{ rotate: spot.phase }}
        animate={reduced ? { rotate: spot.phase } : { rotate: spot.phase + 360 * spot.dir }}
        transition={
          reduced ? { duration: 0 } : { duration: spot.speed, repeat: Infinity, ease: 'linear' }
        }
      />
      {/* bulb: outer glow + hot core */}
      <motion.div
        className="absolute rounded-full"
        style={{
          width: 180,
          height: 180,
          left: -90,
          top: -90,
          background:
            'radial-gradient(circle, rgba(255,120,120,0.95) 0%, rgba(255,20,20,0.75) 22%, rgba(200,0,0,0.25) 50%, transparent 70%)',
          mixBlendMode: 'screen',
        }}
        animate={{ opacity: reduced ? [0.55, 0.8, 0.55] : [0.6, 1, 0.6], scale: reduced ? 1 : [0.9, 1.08, 0.9] }}
        transition={{ duration: reduced ? 2.4 : 0.8, repeat: Infinity, ease: 'easeInOut' }}
      />
      <div
        className="absolute rounded-full"
        style={{
          width: 34,
          height: 34,
          left: -17,
          top: -17,
          background: 'radial-gradient(circle, #fff 0%, #ffd0d0 30%, #ff2a2a 70%)',
          boxShadow: `0 0 24px 10px ${RED}, 0 0 60px 24px rgba(255,0,0,0.6)`,
        }}
      />
    </div>
  );
};

type BarSide = 'top' | 'bottom' | 'left' | 'right';

const EdgeBar: React.FC<{ side: BarSide; reduced: boolean }> = ({ side, reduced }) => {
  const horizontal = side === 'top' || side === 'bottom';
  // top/bottom flash together, left/right flash on the opposite phase.
  const phaseB = !horizontal;
  const thickness = 12;
  const pos: React.CSSProperties = horizontal
    ? { left: 0, right: 0, height: thickness, [side]: 0 }
    : { top: 0, bottom: 0, width: thickness, [side]: 0 };
  const gradDir = horizontal ? '90deg' : '180deg';

  return (
    <motion.div
      className="absolute"
      style={{
        ...pos,
        background: `repeating-linear-gradient(${gradDir}, ${RED} 0 46px, #7a0000 46px 58px)`,
        boxShadow: `0 0 26px 8px rgba(255,20,20,0.85), 0 0 70px 22px rgba(255,0,0,0.45)`,
      }}
      animate={{
        opacity: reduced ? [0.55, 0.85, 0.55] : phaseB ? [0.25, 1, 0.25] : [1, 0.25, 1],
      }}
      transition={{ duration: reduced ? 2.4 : 0.9, repeat: Infinity, ease: 'easeInOut' }}
    />
  );
};

const HAZARD =
  'repeating-linear-gradient(-45deg, #ff1a1a 0 18px, #0a0a0a 18px 36px)';

const AlertBanner: React.FC<{ reduced: boolean }> = ({ reduced }) => {
  const lines = useMemo(() => [...LOG_LINES, ...LOG_LINES], []);

  return (
    <div className="absolute inset-0 flex items-center justify-center px-4">
      <motion.div
        initial={{ scale: 1.25, opacity: 0, rotate: -1 }}
        animate={
          reduced
            ? { scale: 1, opacity: 1, rotate: -1 }
            : { scale: 1, opacity: 1, rotate: -1, x: [0, -4, 3, -2, 4, 0], y: [0, 2, -2, 1, -1, 0] }
        }
        transition={
          reduced
            ? { duration: 0.3 }
            : {
                scale: { duration: 0.18, ease: 'easeOut' },
                opacity: { duration: 0.15 },
                x: { duration: 0.45, repeat: Infinity, ease: 'linear' },
                y: { duration: 0.5, repeat: Infinity, ease: 'linear' },
              }
        }
        className="w-full max-w-3xl"
        style={{
          padding: 10,
          background: HAZARD,
          boxShadow: '0 0 0 3px #000, 0 0 60px 12px rgba(255,0,0,0.65), 0 30px 80px rgba(0,0,0,0.7)',
        }}
      >
        <div
          className="relative overflow-hidden"
          style={{
            background: 'linear-gradient(180deg, rgba(25,0,0,0.96) 0%, rgba(55,0,0,0.96) 100%)',
            border: '3px solid #000',
          }}
        >
          <div className="flex flex-col items-center gap-2 px-6 pt-6 pb-4 text-center">
            <div
              className="flex items-center gap-2 font-mono-tabular text-[11px] font-bold uppercase tracking-[0.35em]"
              style={{ color: '#ffb3b3' }}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden />
              Red alert · vault network
              <Radio className="h-3.5 w-3.5" aria-hidden />
            </div>
            <div className="relative">
              <h2
                className="font-display flex items-center gap-3 text-4xl font-black uppercase leading-none tracking-tight sm:text-6xl"
                style={{
                  color: '#fff',
                  textShadow: reduced
                    ? `0 0 18px ${RED}`
                    : `3px 0 0 rgba(0,255,255,0.55), -3px 0 0 rgba(255,0,60,0.9), 0 0 24px ${RED}`,
                }}
              >
                <AlertTriangle className="h-10 w-10 shrink-0 sm:h-14 sm:w-14" style={{ color: RED }} aria-hidden />
                Intrusion detected
              </h2>
              {!reduced && (
                // glitch slice: a clipped, offset copy that jitters horizontally
                <motion.div
                  aria-hidden
                  className="font-display pointer-events-none absolute inset-0 flex items-center gap-3 text-4xl font-black uppercase leading-none tracking-tight sm:text-6xl"
                  style={{ color: '#ff4d4d', clipPath: 'inset(42% 0 38% 0)' }}
                  animate={{ x: [0, 10, -8, 0, 6, 0], opacity: [0, 1, 1, 0, 1, 0] }}
                  transition={{ duration: 0.7, repeat: Infinity, ease: 'linear' }}
                >
                  <span className="h-10 w-10 shrink-0 sm:h-14 sm:w-14" />
                  Intrusion detected
                </motion.div>
              )}
            </div>
            <div
              className="font-display text-base font-extrabold uppercase tracking-wide sm:text-xl"
              style={{ color: '#ffd5d5' }}
            >
              Vault network flooded — DDoS in progress
            </div>
          </div>

          {/* scrolling traffic log */}
          <div
            className="relative mx-4 mb-4 h-24 overflow-hidden"
            style={{
              background: 'rgba(0,0,0,0.55)',
              border: '1px solid rgba(255,40,40,0.5)',
              maskImage: 'linear-gradient(180deg, transparent 0%, black 22%, black 78%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(180deg, transparent 0%, black 22%, black 78%, transparent 100%)',
            }}
          >
            <motion.ul
              className="font-mono-tabular px-3 text-[11px] leading-[18px] sm:text-xs"
              style={{ color: '#ff8a8a' }}
              animate={reduced ? { y: 0 } : { y: ['0%', '-50%'] }}
              transition={reduced ? { duration: 0 } : { duration: 6, repeat: Infinity, ease: 'linear' }}
            >
              {lines.map((line, i) => (
                <li key={i} className="whitespace-nowrap">
                  <span style={{ color: '#ff3b3b' }}>[!]</span>{' '}
                  <span style={{ color: '#7f7f7f' }}>
                    {String(14 + Math.floor(i / 6)).padStart(2, '0')}:
                    {String((i * 7) % 60).padStart(2, '0')}:{String((i * 13) % 60).padStart(2, '0')}
                  </span>{' '}
                  {line}
                </li>
              ))}
            </motion.ul>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export const BreachAlarmOverlay: React.FC<{ active: boolean }> = ({ active }) => {
  const reduced = useReducedMotion() ?? false;

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="breach-alarm"
          role="alert"
          aria-live="assertive"
          aria-label="Intrusion detected. Vault network flooded, DDoS in progress."
          className="fixed inset-0 z-[80] pointer-events-none overflow-hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.15, ease: 'easeOut' } }}
          exit={{ opacity: 0, transition: { duration: 0.3, ease: 'easeIn' } }}
        >
          {/* 1. red wash */}
          <div className="absolute inset-0" style={{ background: 'rgba(170, 0, 0, 0.30)' }} />
          <motion.div
            className="absolute inset-0"
            style={{ background: 'rgba(255, 0, 0, 0.55)', mixBlendMode: 'overlay' }}
            animate={{ opacity: reduced ? [0.4, 0.75, 0.4] : [0.35, 0.95, 0.35] }}
            transition={{ duration: reduced ? 2.4 : 0.8, repeat: Infinity, ease: 'easeInOut' }}
          />

          {/* 2. vignette */}
          <motion.div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(ellipse at center, transparent 30%, rgba(150,0,0,0.55) 62%, ${DEEP} 100%)`,
              boxShadow: 'inset 0 0 160px 60px rgba(90,0,0,0.85)',
            }}
            animate={{ opacity: reduced ? [0.75, 0.95, 0.75] : [0.7, 1, 0.7] }}
            transition={{ duration: reduced ? 2.4 : 0.8, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
          />

          {/* 3. rotating beacons */}
          {BEACONS.map((spot) => (
            <Beacon key={spot.id} spot={spot} reduced={reduced} />
          ))}

          {/* 4. edge light bars */}
          {(['top', 'bottom', 'left', 'right'] as BarSide[]).map((side) => (
            <EdgeBar key={side} side={side} reduced={reduced} />
          ))}

          {/* 5. scanlines + glitch band */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)',
              mixBlendMode: 'multiply',
            }}
          />
          {!reduced && (
            <motion.div
              className="absolute inset-x-0 h-24"
              style={{
                background:
                  'linear-gradient(180deg, transparent, rgba(255,60,60,0.18) 45%, rgba(255,255,255,0.08) 50%, rgba(255,60,60,0.18) 55%, transparent)',
                mixBlendMode: 'screen',
              }}
              initial={{ top: '-15%' }}
              animate={{ top: ['-15%', '110%'] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
            />
          )}

          {/* 6. center alert */}
          <AlertBanner reduced={reduced} />
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default BreachAlarmOverlay;
