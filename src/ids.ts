import { customAlphabet } from "nanoid";

const gen = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 10);

export const newId = (prefix: string) => `${prefix}_${gen()}`;

export const layerPrefix: Record<string, string> = {
  text: "txt",
  image: "img",
  shape: "shp",
  fade: "fad",
};
