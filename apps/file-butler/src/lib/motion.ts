/* Motion presets (Design-Armoury: "motion with restraint"). Springs settle quickly and never bounce
   more than once; every animated element respects the OS reduced-motion setting through
   <MotionConfig reducedMotion="user"> in App. */
export const glide = { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 } as const;
export const soft = { type: 'spring', stiffness: 300, damping: 30 } as const;
export const fold = { duration: 0.45, ease: [0.22, 0.9, 0.3, 1] } as const;
