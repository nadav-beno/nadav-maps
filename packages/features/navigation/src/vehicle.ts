/**
 * What drives on the map during navigation, like Waze's "my car": Google's blue arrow by default,
 * or a car seen from above in a few colours, a jeep, a truck or a motorbike. Drawn on a canvas
 * (nothing downloaded), pointing up; the map rotates it with the direction of travel.
 */
export type VehicleId = 'arrow' | 'car-red' | 'car-blue' | 'car-white' | 'jeep' | 'truck' | 'moto';

export const VEHICLES: { id: VehicleId; label: string }[] = [
  { id: 'arrow', label: 'חץ' },
  { id: 'car-red', label: 'מכונית אדומה' },
  { id: 'car-blue', label: 'מכונית כחולה' },
  { id: 'car-white', label: 'מכונית לבנה' },
  { id: 'jeep', label: 'ג׳יפ' },
  { id: 'truck', label: 'משאית' },
  { id: 'moto', label: 'אופנוע' },
];

export const VEHICLE_SIZE = 112;

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function shadow(g: CanvasRenderingContext2D, on: boolean) {
  g.shadowColor = on ? 'rgba(0,0,0,0.4)' : 'transparent';
  g.shadowBlur = on ? 8 : 0;
  g.shadowOffsetY = on ? 2 : 0;
}

function arrow(g: CanvasRenderingContext2D, fill: string, edge: string) {
  shadow(g, true);
  g.beginPath();
  g.arc(0, 0, 34, 0, Math.PI * 2);
  g.fillStyle = '#ffffff';
  g.fill();
  shadow(g, false);
  g.beginPath();
  g.moveTo(0, -24);
  g.lineTo(19, 20);
  g.lineTo(0, 10);
  g.lineTo(-19, 20);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = 3;
  g.strokeStyle = edge;
  g.stroke();
}

/** A car from above: body, windscreen, rear window, mirrors, lights. `w`×`l` in canvas pixels. */
function car(g: CanvasRenderingContext2D, body: string, glass: string, w: number, l: number, roofRack = false) {
  const x = -w / 2, y = -l / 2;
  // Wheels peeking out.
  g.fillStyle = '#202124';
  for (const [wx, wy] of [[x - 2, y + l * 0.16], [x + w - 4, y + l * 0.16], [x - 2, y + l * 0.68], [x + w - 4, y + l * 0.68]]) roundRect(g, wx, wy, 6, l * 0.16, 2), g.fill();
  shadow(g, true);
  roundRect(g, x, y, w, l, w * 0.32);
  g.fillStyle = body;
  g.fill();
  shadow(g, false);
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.stroke();
  // Mirrors.
  g.fillStyle = body;
  roundRect(g, x - 5, y + l * 0.3, 6, 5, 2), g.fill();
  roundRect(g, x + w - 1, y + l * 0.3, 6, 5, 2), g.fill();
  // Windscreen (front is up) and rear window.
  g.fillStyle = glass;
  g.beginPath();
  g.moveTo(x + w * 0.12, y + l * 0.3);
  g.lineTo(x + w * 0.88, y + l * 0.3);
  g.lineTo(x + w * 0.78, y + l * 0.44);
  g.lineTo(x + w * 0.22, y + l * 0.44);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(x + w * 0.2, y + l * 0.78);
  g.lineTo(x + w * 0.8, y + l * 0.78);
  g.lineTo(x + w * 0.86, y + l * 0.88);
  g.lineTo(x + w * 0.14, y + l * 0.88);
  g.closePath();
  g.fill();
  if (roofRack) {
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = 2;
    for (const f of [0.52, 0.6, 0.68]) {
      g.beginPath();
      g.moveTo(x + w * 0.24, y + l * f);
      g.lineTo(x + w * 0.76, y + l * f);
      g.stroke();
    }
  }
  // Headlights and tail lights.
  g.fillStyle = '#fff6c4';
  roundRect(g, x + w * 0.1, y + 2, w * 0.22, 5, 2), g.fill();
  roundRect(g, x + w * 0.68, y + 2, w * 0.22, 5, 2), g.fill();
  g.fillStyle = '#d93025';
  roundRect(g, x + w * 0.1, y + l - 6, w * 0.2, 4, 2), g.fill();
  roundRect(g, x + w * 0.7, y + l - 6, w * 0.2, 4, 2), g.fill();
}

function truck(g: CanvasRenderingContext2D) {
  const w = 34, l = 74, x = -w / 2, y = -l / 2;
  shadow(g, true);
  // Trailer, then the cab in front of it.
  roundRect(g, x, y + 20, w, l - 20, 4);
  g.fillStyle = '#e8eaed';
  g.fill();
  shadow(g, false);
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.stroke();
  shadow(g, true);
  roundRect(g, x + 1, y, w - 2, 19, 6);
  g.fillStyle = '#f9ab00';
  g.fill();
  shadow(g, false);
  g.stroke();
  g.fillStyle = '#37474f';
  roundRect(g, x + 5, y + 4, w - 10, 6, 2), g.fill();
}

function moto(g: CanvasRenderingContext2D) {
  shadow(g, true);
  // Wheels, then the body and the rider's helmet.
  g.fillStyle = '#202124';
  roundRect(g, -3.5, -30, 7, 16, 3), g.fill();
  roundRect(g, -3.5, 14, 7, 16, 3), g.fill();
  roundRect(g, -8, -18, 16, 38, 7);
  g.fillStyle = '#d93025';
  g.fill();
  shadow(g, false);
  g.strokeStyle = '#202124';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(-14, -16);
  g.lineTo(14, -16);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, 8, 0, Math.PI * 2);
  g.fillStyle = '#202124';
  g.fill();
  g.beginPath();
  g.arc(0, -2, 4, 0, Math.PI * 2);
  g.fillStyle = '#9aa0a6';
  g.fill();
}

/** Draws the vehicle centred in a VEHICLE_SIZE square canvas context. */
export function drawVehicle(g: CanvasRenderingContext2D, id: VehicleId, arrowFill = '#4285f4', arrowEdge = '#1967d2') {
  g.save();
  g.translate(VEHICLE_SIZE / 2, VEHICLE_SIZE / 2);
  switch (id) {
    case 'car-red':
      car(g, '#d93025', '#3c4043', 34, 66);
      break;
    case 'car-blue':
      car(g, '#1a73e8', '#283593', 34, 66);
      break;
    case 'car-white':
      car(g, '#f8f9fa', '#5f6368', 34, 66);
      break;
    case 'jeep':
      car(g, '#202124', '#5f6368', 38, 68, true);
      break;
    case 'truck':
      truck(g);
      break;
    case 'moto':
      moto(g);
      break;
    default:
      arrow(g, arrowFill, arrowEdge);
  }
  g.restore();
}

/** A small picture of each vehicle for the settings (data URLs; empty where there is no canvas). */
export function vehiclePreview(id: VehicleId): string {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = VEHICLE_SIZE;
    const g = c.getContext('2d');
    if (!g) return '';
    drawVehicle(g, id);
    return c.toDataURL();
  } catch {
    return '';
  }
}
