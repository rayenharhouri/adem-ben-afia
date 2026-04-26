const fs = require("fs");
const path = require("path");

const targetUrl = "https://adembenafia.netlify.app";
const version = 2;
const size = 21 + (version - 1) * 4;
const dataCodewords = 34;
const ecCodewords = 10;
const remainderBits = 7;
const quietZone = 4;
const darkColor = "#082f62";

function appendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function makeDataCodewords(text) {
  const bytes = [...Buffer.from(text, "utf8")];
  if (bytes.length > 32) {
    throw new Error("This fixed Version 2 QR generator supports up to 32 bytes.");
  }
  const bits = [];
  appendBits(bits, 0b0100, 4);
  appendBits(bits, bytes.length, 8);
  bytes.forEach((byte) => appendBits(bits, byte, 8));
  appendBits(bits, 0, Math.min(4, dataCodewords * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }

  const pads = [0xec, 0x11];
  for (let i = 0; data.length < dataCodewords; i += 1) {
    data.push(pads[i % 2]);
  }
  return data;
}

function gfMultiply(x, y) {
  let result = 0;
  while (y > 0) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>>= 1;
  }
  return result;
}

function gfPow(x, power) {
  let result = 1;
  for (let i = 0; i < power; i += 1) result = gfMultiply(result, x);
  return result;
}

function polyMultiply(left, right) {
  const result = Array(left.length + right.length - 1).fill(0);
  for (let i = 0; i < left.length; i += 1) {
    for (let j = 0; j < right.length; j += 1) {
      result[i + j] ^= gfMultiply(left[i], right[j]);
    }
  }
  return result;
}

function reedSolomonGenerator(degree) {
  let result = [1];
  for (let i = 0; i < degree; i += 1) {
    result = polyMultiply(result, [1, gfPow(2, i)]);
  }
  return result;
}

function reedSolomonRemainder(data, degree) {
  const generator = reedSolomonGenerator(degree);
  const message = data.concat(Array(degree).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const factor = message[i];
    if (factor === 0) continue;
    for (let j = 0; j < generator.length; j += 1) {
      message[i + j] ^= gfMultiply(generator[j], factor);
    }
  }
  return message.slice(data.length);
}

function makeMatrix() {
  return Array.from({ length: size }, () => Array(size).fill(false));
}

const functions = makeMatrix();

function inBounds(x, y) {
  return x >= 0 && x < size && y >= 0 && y < size;
}

function setFunction(modules, x, y, isDark) {
  if (!inBounds(x, y)) return;
  modules[y][x] = isDark;
  functions[y][x] = true;
}

function setModule(modules, x, y, isDark) {
  if (inBounds(x, y)) modules[y][x] = isDark;
}

function drawFinder(modules, cx, cy) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(modules, x, y, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(modules, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      setFunction(modules, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function getBit(value, index) {
  return ((value >>> index) & 1) !== 0;
}

function drawFormatBits(modules, mask, markAsFunction) {
  const formatEclLow = 1;
  const data = (formatEclLow << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ (((remainder >>> 9) & 1) * 0x537);
  }
  const bits = ((data << 10) | remainder) ^ 0x5412;
  const setter = markAsFunction ? setFunction : setModule;

  for (let i = 0; i <= 14; i += 1) {
    setter(modules, 8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, getBit(bits, i));
    setter(modules, i < 8 ? size - i - 1 : i < 9 ? 15 - i : 14 - i, 8, getBit(bits, i));
  }
  setter(modules, 8, size - 8, true);
}

function drawFunctionPatterns(modules) {
  drawFinder(modules, 3, 3);
  drawFinder(modules, size - 4, 3);
  drawFinder(modules, 3, size - 4);
  drawAlignment(modules, 18, 18);

  for (let i = 8; i <= size - 9; i += 1) {
    const isDark = i % 2 === 0;
    setFunction(modules, 6, i, isDark);
    setFunction(modules, i, 6, isDark);
  }

  drawFormatBits(modules, 0, true);
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      throw new Error(`Invalid mask ${mask}`);
  }
}

function placeData(baseModules, codewords, mask) {
  const modules = baseModules.map((row) => row.slice());
  const bits = [];
  codewords.forEach((codeword) => appendBits(bits, codeword, 8));

  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (functions[y][x]) continue;
        const value = bitIndex < bits.length && bits[bitIndex] === 1;
        modules[y][x] = value !== maskBit(mask, x, y);
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  drawFormatBits(modules, mask, false);
  if (bitIndex !== bits.length + remainderBits) {
    throw new Error(`QR data placement mismatch: placed ${bitIndex} bits, expected ${bits.length + remainderBits}.`);
  }
  return modules;
}

function penaltyScore(modules) {
  let penalty = 0;

  for (let y = 0; y < size; y += 1) {
    let runColor = modules[y][0];
    let runLength = 1;
    for (let x = 1; x < size; x += 1) {
      if (modules[y][x] === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += runLength - 2;
        runColor = modules[y][x];
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += runLength - 2;
  }

  for (let x = 0; x < size; x += 1) {
    let runColor = modules[0][x];
    let runLength = 1;
    for (let y = 1; y < size; y += 1) {
      if (modules[y][x] === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) penalty += runLength - 2;
        runColor = modules[y][x];
        runLength = 1;
      }
    }
    if (runLength >= 5) penalty += runLength - 2;
  }

  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y][x];
      if (modules[y][x + 1] === color && modules[y + 1][x] === color && modules[y + 1][x + 1] === color) {
        penalty += 3;
      }
    }
  }

  const pattern = [true, false, true, true, true, false, true];
  const hasLightRun = (line, start, direction) => {
    for (let i = 0; i < 4; i += 1) {
      const index = start + i * direction;
      if (index < 0 || index >= size || line[index]) return false;
    }
    return true;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x <= size - 7; x += 1) {
      if (pattern.every((value, i) => modules[y][x + i] === value)) {
        if (hasLightRun(modules[y], x - 4, 1) || hasLightRun(modules[y], x + 7, 1)) penalty += 40;
      }
    }
  }

  for (let x = 0; x < size; x += 1) {
    const column = modules.map((row) => row[x]);
    for (let y = 0; y <= size - 7; y += 1) {
      if (pattern.every((value, i) => column[y + i] === value)) {
        if (hasLightRun(column, y - 4, 1) || hasLightRun(column, y + 7, 1)) penalty += 40;
      }
    }
  }

  const darkModules = modules.flat().filter(Boolean).length;
  const totalModules = size * size;
  penalty += Math.floor(Math.abs(darkModules * 20 - totalModules * 10) / totalModules) * 10;
  return penalty;
}

function toSvg(modules) {
  const fullSize = size + quietZone * 2;
  const pathData = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) {
        pathData.push(`M${x + quietZone} ${y + quietZone}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fullSize} ${fullSize}" role="img" aria-label="رمز QR لزيارة موقع آدم بن عافية" shape-rendering="crispEdges">
  <title>QR Code - ${targetUrl}</title>
  <rect width="${fullSize}" height="${fullSize}" rx="2" fill="#ffffff"/>
  <path fill="${darkColor}" d="${pathData.join("")}"/>
</svg>
`;
}

const baseModules = makeMatrix();
drawFunctionPatterns(baseModules);

const data = makeDataCodewords(targetUrl);
const ec = reedSolomonRemainder(data, ecCodewords);
const codewords = data.concat(ec);

let bestModules = null;
let bestPenalty = Infinity;
for (let mask = 0; mask < 8; mask += 1) {
  const candidate = placeData(baseModules, codewords, mask);
  const score = penaltyScore(candidate);
  if (score < bestPenalty) {
    bestPenalty = score;
    bestModules = candidate;
  }
}

const outputDir = path.join(__dirname, "..", "assets");
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, "qr-adembenafia.svg"), toSvg(bestModules), "utf8");

console.log(`Generated assets/qr-adembenafia.svg for ${targetUrl}`);
