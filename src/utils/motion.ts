import type { Transition, Variants } from 'framer-motion';

export const KAIRO_SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 32,
  mass: 0.8,
};

export const KAIRO_SPRING_SMOOTH: Transition = {
  type: 'spring',
  stiffness: 320,
  damping: 28,
  mass: 0.9,
};

export const KAIRO_EASE_CINEMATIC: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const kairoPageTransition: Transition = {
  duration: 0.24,
  ease: KAIRO_EASE_CINEMATIC,
};

export const kairoCardVariants: Variants = {
  hidden: { opacity: 0, y: 12, scale: 0.985 },
  visible: (idx: number = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.28,
      delay: Math.min((idx % 12) * 0.025, 0.22),
      ease: KAIRO_EASE_CINEMATIC,
    },
  }),
};

export const kairoHoverLift = {
  y: -3,
  transition: { duration: 0.18, ease: KAIRO_EASE_CINEMATIC },
};

export const kairoTapPress = {
  scale: 0.985,
  transition: { duration: 0.1 },
};
