import { C } from "./palette";
import { canvas, rect, type Ctx } from "./paint";

/** Original stylised avatar: voluminous dark curly hair, medium warm skin, slim build,
 *  black tee, loose black trousers, silver watch. Two drawn views (front/back), mirrored for left/right. */
export type View = "front" | "back";
export type Pose = "idle" | "walk" | "sit" | "type";
export const AV_W = 24;
export const AV_H = 34;

function head(g: Ctx, view: View, bob: number) {
  const y = 1 + bob;
  // hair mass with curl bumps
  rect(g, 6, y + 1, 12, 5, C.hair);
  rect(g, 7, y, 10, 1, C.hair);
  for (const cx of [7, 10, 13, 16]) rect(g, cx, y - 1, 2, 1, C.hair);
  rect(g, 5, y + 3, 1, 2, C.hair);
  rect(g, 18, y + 3, 1, 2, C.hair);
  rect(g, 8, y + 1, 2, 1, C.hairHi);
  rect(g, 13, y + 2, 2, 1, C.hairHi);
  if (view === "back") {
    rect(g, 6, y + 6, 12, 4, C.hair);
    rect(g, 7, y + 10, 10, 1, C.hair);
    rect(g, 9, y + 8, 2, 1, C.hairHi);
    rect(g, 13, y + 9, 2, 1, C.hairHi);
    rect(g, 10, y + 11, 4, 2, C.skinShade); // neck
    return;
  }
  // face
  rect(g, 8, y + 5, 8, 6, C.skin);
  rect(g, 8, y + 9, 8, 2, C.skinShade);
  rect(g, 6, y + 5, 2, 4, C.hair); // side curls
  rect(g, 16, y + 5, 2, 4, C.hair);
  rect(g, 9, y + 7, 2, 1, C.ink); // eyes
  rect(g, 13, y + 7, 2, 1, C.ink);
  rect(g, 11, y + 9, 2, 1, C.skinShade); // mouth
  rect(g, 10, y + 11, 4, 2, C.skinShade); // neck
}

/** Small details the owner bought: a bracelet on the right wrist (screen left) and a ring on the same hand. */
export interface AvatarStyle { bracelet?: boolean; ring?: boolean }

function torso(g: Ctx, bob: number, armSwing: number, style: AvatarStyle) {
  const y = 13 + bob;
  rect(g, 7, y, 10, 9, C.tee);
  rect(g, 7, y, 10, 1, C.teeHi);
  rect(g, 8, y + 3, 2, 4, C.teeHi);
  // short sleeves and forearms
  rect(g, 4, y, 3, 4, C.tee);
  rect(g, 17, y, 3, 4, C.tee);
  rect(g, 4, y + 4 + armSwing, 2, 4, C.skin);
  rect(g, 18, y + 4 - armSwing, 2, 4, C.skin);
  rect(g, 18, y + 6 - armSwing, 2, 1, C.watch); // silver watch on the left wrist
  if (style.bracelet) rect(g, 4, y + 6 + armSwing, 2, 1, "#c9a13e");
  if (style.ring) rect(g, 4, y + 7 + armSwing, 1, 1, "#f4f6fb");
}

function legs(g: Ctx, lift: number, seated: boolean) {
  if (seated) {
    rect(g, 7, 22, 10, 4, C.pants);
    rect(g, 7, 22, 10, 1, C.pantsHi);
    return;
  }
  const top = 22;
  // left leg (screen-left) and right leg, lift in {-1,0,1}
  rect(g, 7, top + (lift > 0 ? 2 : 0), 5, 7 - (lift > 0 ? 2 : 0), C.pants);
  rect(g, 12, top + (lift < 0 ? 2 : 0), 5, 7 - (lift < 0 ? 2 : 0), C.pants);
  rect(g, 11, top + 2, 1, 5, C.pantsHi);
  rect(g, 7, 29 - (lift > 0 ? 2 : 0), 5, 2, C.shoe);
  rect(g, 12, 29 - (lift < 0 ? 2 : 0), 5, 2, C.shoe);
  rect(g, 7, 31 - (lift > 0 ? 2 : 0), 5, 1, C.sole);
  rect(g, 12, 31 - (lift < 0 ? 2 : 0), 5, 1, C.sole);
}

export function drawAvatar(view: View, pose: Pose, frame: number, mirror: boolean, style: AvatarStyle = {}): HTMLCanvasElement {
  const { c, g } = canvas(AV_W, AV_H);
  if (mirror) {
    g.translate(AV_W, 0);
    g.scale(-1, 1);
  }
  g.fillStyle = "rgba(0,0,0,0.25)";
  g.fillRect(6, 31, 12, 2); // soft contact shadow
  if (pose === "walk") {
    const f = frame % 4;
    const bob = f === 1 || f === 3 ? -1 : 0;
    const lift = f === 1 ? 1 : f === 3 ? -1 : 0;
    legs(g, lift, false);
    torso(g, bob, lift, style);
    head(g, view, bob);
  } else if (pose === "sit" || pose === "type") {
    const typing = pose === "type" ? (frame % 2 === 0 ? 1 : -1) : 0;
    legs(g, 0, true);
    torso(g, 0, typing, style);
    head(g, "back", 0);
  } else {
    const bob = frame % 2 === 1 ? 1 : 0; // breathing
    legs(g, 0, false);
    torso(g, bob, 0, style);
    head(g, view, bob);
  }
  return c;
}

export const AV_FRAMES: Record<Pose, number> = { idle: 2, walk: 4, sit: 1, type: 2 };
