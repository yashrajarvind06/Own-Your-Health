import { type ReactNode, useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, PanResponder, Platform, Pressable, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { useReduceMotion } from "./Loading";

const native = Platform.OS !== "web";
const DRAWER = Easing.bezier(0.32, 0.72, 0, 1); // the iOS sheet curve
// Apple's sheet spring (damping ratio 0.8, response 0.3 s) and its critically damped twin for the exit
const SETTLE = { stiffness: 439, damping: 33.5, mass: 1 };
const EXIT = { stiffness: 439, damping: 41.9, mass: 1, overshootClamping: true };
// PanResponder gives px/ms; Animated.spring wants px/s
const perSec = (v: number) => v * 1000;
// where a flick would come to rest (Apple's momentum projection, deceleration 0.998)
const project = (vMs: number) => (vMs * 0.998) / (1 - 0.998);
// resistance that grows the further past the edge you pull
const rubberband = (over: number, dim: number, c = 0.55) => (over * dim * c) / (dim + c * Math.abs(over));

/**
 * Bottom sheet: the scrim fades while the sheet slides up; drag the grabber down to dismiss (distance or flick).
 * Pass the caller's own sheet style; children are everything that used to follow the grabber.
 */
export function Sheet({ visible, onClose, style, grabberStyle, scrim = "rgba(15,23,42,0.35)", children }: {
  visible: boolean; onClose: () => void; style?: StyleProp<ViewStyle>; grabberStyle?: StyleProp<ViewStyle>; scrim?: string; children: ReactNode;
}) {
  const reduce = useReduceMotion();
  const winH = useWindowDimensions().height;
  const [mounted, setMounted] = useState(visible);
  const [h, setH] = useState(winH);
  const hRef = useRef(winH);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const reduceRef = useRef(reduce);
  reduceRef.current = reduce;
  const y = useRef(new Animated.Value(winH)).current; // 0 = open, sheet height = off-screen
  const fade = useRef(new Animated.Value(reduce ? 0 : 1)).current; // moves only under Reduce Motion
  const start = useRef(0);
  const leaving = useRef(false);

  const animateOut = (vy = 0, then?: () => void) => {
    leaving.current = true;
    // a reopen mid-exit stops this animation (finished: false), and then the sheet must stay mounted
    const end = ({ finished }: { finished: boolean }) => { if (!finished) return; leaving.current = false; setMounted(false); then?.(); };
    if (reduceRef.current) return Animated.timing(fade, { toValue: 0, duration: 150, easing: Easing.out(Easing.quad), useNativeDriver: native }).start(end);
    if (vy > 0) return Animated.spring(y, { toValue: hRef.current, velocity: perSec(vy), ...EXIT, useNativeDriver: native }).start(end);
    Animated.timing(y, { toValue: hRef.current, duration: 300, easing: DRAWER, useNativeDriver: native }).start(end);
  };

  useEffect(() => {
    if (visible) {
      const reopening = leaving.current;
      leaving.current = false;
      setMounted(true);
      if (reduce) {
        y.setValue(0);
        if (!reopening) fade.setValue(0);
        Animated.timing(fade, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
      } else {
        fade.setValue(1);
        if (!reopening) y.setValue(hRef.current); // a reopen continues from where the exit was caught
        Animated.timing(y, { toValue: 0, duration: 500, easing: DRAWER, useNativeDriver: native }).start();
      }
    } else if (mounted && !leaving.current) animateOut();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 2,
    onPanResponderGrant: () => y.stopAnimation((v) => { start.current = v; }), // catch it mid-flight
    onPanResponderMove: (_, g) => {
      const d = start.current + g.dy;
      y.setValue(d >= 0 ? d : rubberband(d, hRef.current)); // 1:1 down, rubber band up
    },
    onPanResponderRelease: (_, g) => {
      const d = Math.max(0, start.current + g.dy);
      // decide from where the gesture is going, not where the finger let go
      if (d + project(g.vy) > hRef.current * 0.5 || (g.dy > 20 && g.vy > 0.5)) animateOut(Math.max(g.vy, 0.01), closeRef.current);
      else Animated.spring(y, { toValue: 0, velocity: perSec(g.vy), ...SETTLE, useNativeDriver: native }).start();
    },
    onPanResponderTerminate: () => Animated.spring(y, { toValue: 0, ...SETTLE, useNativeDriver: native }).start(),
  })).current;

  if (!mounted) return null;
  const scrimOpacity = reduce ? fade : y.interpolate({ inputRange: [0, h], outputRange: [1, 0], extrapolate: "clamp" });
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: scrimOpacity }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <View style={st.dock} pointerEvents="box-none">
        <Animated.View
          style={[style, { transform: [{ translateY: y }], opacity: reduce ? fade : 1 }]}
          onLayout={(e) => { hRef.current = e.nativeEvent.layout.height; setH(e.nativeEvent.layout.height); }}>
          <View {...pan.panHandlers} style={[st.handle, !native && ({ touchAction: "none", cursor: "grab" } as any)]} accessibilityLabel="Drag down to close">
            <View style={grabberStyle ?? st.grabber} />
          </View>
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  dock: { flex: 1, justifyContent: "flex-end" },
  // the whole grabber row is the drag target, full width
  handle: { alignSelf: "stretch", alignItems: "center", paddingTop: 6, paddingBottom: 10 },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: "#cfd6e2" },
});
