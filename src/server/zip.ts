import { crc32 } from "node:zlib";
/** A zip archive holding one small uncompressed file, which is all a WordPress plugin upload needs. */
export function zipOne(name: string, data: Buffer): Buffer {
  const n = Buffer.from(name), crc = crc32(data), common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(0x21, 8); // version 2.0, UTF-8 name, stored, dated 1980-01-01
  common.writeUInt32LE(crc, 10); common.writeUInt32LE(data.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(n.length, 22);
  const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, n, data]);
  const central = Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), common, Buffer.alloc(14), n]);
  const end = Buffer.alloc(22); end.write("PK\x05\x06", "latin1"); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}
