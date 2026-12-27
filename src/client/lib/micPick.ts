
export interface MicInfo {
  deviceId: string;
  label: string;
}

const BLUETOOTH = /airpods|bluetooth|hands-?free|headset|\bbuds?(?![a-z])|beats|bose|jabra|wh-1000|wf-1000|\bhfp\b|\bhsp\b/i;
const GOOD = /built-?in|macbook|internal|imac|usb|webcam|blue yeti|yeti|shure|rode|audio-technica|focusrite|scarlett|interface/i;

/* the browser's own "Default" and "Communications" entries repeat a real device */
const real = (d: MicInfo) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications';

const PHONE = /iphone|ipad|continuity/i;
/* a microphone Auto takes only when there's no other */
const AVOID = (label: string) => BLUETOOTH.test(label) || PHONE.test(label);

export const isBluetoothMic = (label: string) => BLUETOOTH.test(label);

/* the microphone Auto uses: its device id, or '' (the browser's default) when names aren't known yet or every
   microphone is a headset's; `dead`: microphones that gave no signal when opened, left out; `last`: the one Auto
   opened last time, kept while it's plugged in (and not a headset's or a phone's) */
export function pickMic(devices: MicInfo[], dead: readonly string[] = [], last = ''): string {
  const list = devices.filter(real).filter((d) => !dead.includes(d.deviceId));
  if (!list.length || list.every((d) => !d.label)) return '';
  const kept = last ? list.find((d) => d.deviceId === last) : undefined;
  if (kept && !AVOID(kept.label)) return kept.deviceId;
  const score = (d: MicInfo) => (AVOID(d.label) ? -10 : 0) + (GOOD.test(d.label) && !AVOID(d.label) ? 5 : 0);
  const best = [...list].sort((a, b) => score(b) - score(a))[0];
  /* only headsets or phones: the default (which is one of them) */
  if (AVOID(best.label)) return '';
  /* the browser's default is already fine (not Bluetooth, not a phone): keep it */
  const dflt = devices.find((d) => d.deviceId === 'default');
  if (dflt && !AVOID(dflt.label) && score(best) <= 0) return '';
  return best.deviceId;
}
