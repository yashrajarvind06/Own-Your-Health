import { Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";

const SIDE = 480; // enough to recognise a face on the card; keeps the photo around 40-60 KB

/** Opens the camera for a square face photo and returns it as a small JPEG data URL,
 *  or null if cancelled. Throws with a readable message if camera access is refused. */
export async function takeProfilePhoto(): Promise<string | null> {
  if (Platform.OS !== "web") {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error("Allow camera access in Settings to add your photo.");
  }
  const res = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.5, base64: Platform.OS !== "web",
    cameraType: ImagePicker.CameraType.front,
  });
  if (res.canceled) return null;
  const a = res.assets[0];
  // shortcut: native sends the camera's own square crop at quality 0.5 (no resize without expo-image-manipulator); add it if photos come out too big
  if (Platform.OS !== "web") return `data:image/jpeg;base64,${a.base64}`;
  return squareJpeg(a.uri);
}

/** Web: centre-crop to a square and scale to SIDE px. */
async function squareJpeg(uri: string): Promise<string> {
  const bmp = await createImageBitmap(await (await fetch(uri)).blob(), { imageOrientation: "from-image" });
  const s = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(SIDE, s);
  canvas.getContext("2d")!.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
