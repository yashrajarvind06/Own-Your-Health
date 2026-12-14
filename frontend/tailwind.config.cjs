module.exports = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Instrument Sans: precise and calm, dealt by the design-taste skill for a clinical workspace
      fontFamily: { sans: ['"Instrument Sans"', "ui-sans-serif", "system-ui", "sans-serif"] },
      // Entrance once on load (sign-in form); hover/press timings follow the same skill
      keyframes: { enter: { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "none" } } },
      animation: { enter: "enter 1.1s cubic-bezier(.22,1,.36,1) both", fill: "enter .5s cubic-bezier(.22,1,.36,1) both" },
      transitionTimingFunction: { ui: "cubic-bezier(.2,.8,.2,1)" },
    },
  },
  plugins: [],
};
