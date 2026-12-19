module.exports = {
  // hover: styles only on devices that can really hover, so a tap never leaves a button stuck lifted
  future: { hoverOnlyWhenSupported: true },
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Instrument Sans: precise and calm, dealt by the design-taste skill for a clinical workspace
      fontFamily: { sans: ['"Instrument Sans"', "ui-sans-serif", "system-ui", "sans-serif"] },
      // Entrance once on load (sign-in form); hover/press timings follow the same skill
      // pop: menus grow from their trigger (set transform-origin); fade: the same entrance under reduced motion
      keyframes: {
        enter: { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "none" } },
        pop: { from: { opacity: "0", transform: "scale(0.97)" }, to: { opacity: "1", transform: "none" } },
        fade: { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: {
        enter: "enter 1.1s cubic-bezier(.22,1,.36,1) both",
        fill: "enter .5s cubic-bezier(.22,1,.36,1) both",
        pop: "pop 150ms cubic-bezier(0.23, 1, 0.32, 1) both",
        fade: "fade 150ms ease-out both",
      },
      transitionTimingFunction: { ui: "cubic-bezier(.2,.8,.2,1)" },
    },
  },
  plugins: [],
};
