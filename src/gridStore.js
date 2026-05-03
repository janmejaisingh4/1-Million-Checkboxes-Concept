export function createGridStore(redis, rows, cols) {
  const key = 'checkbox:bitmap';
  const totalBits = rows * cols;

  async function initialize() {
    const exists = await redis.exists(key);
    if (!exists) {
      await redis.set(key, Buffer.alloc(Math.ceil(totalBits / 8), 0));
    }
  }

  async function getBit(index) {
    return await redis.getBit(key, index);
  }

  async function setBit(index, value) {
    await redis.setBit(key, index, value ? 1 : 0);
    return value ? 1 : 0;
  }

  async function toggleBit(index) {
    const current = await getBit(index);
    const nextValue = current ? 0 : 1;
    await setBit(index, nextValue);
    return nextValue;
  }

  async function readRegion(row, col, rowCount, colCount) {
    const rowsData = [];
    for (let r = row; r < row + rowCount; r += 1) {
      const rowOffset = r * cols + col;
      const bits = await readBitRange(rowOffset, colCount);
      rowsData.push(bits);
    }
    return rowsData;
  }

  async function readBitRange(offset, count) {
    const values = [];
    const chunkSize = 32;
    let fetched = 0;
    while (fetched < count) {
      const size = Math.min(chunkSize, count - fetched);
      const wordOffset = offset + fetched;
      const response = await redis.bitField(key, [{ type: `u${size}`, offset: wordOffset }]);
      const value = Number(response[0] ?? 0);
      for (let bit = 0; bit < size; bit += 1) {
        const bitValue = (value >> (size - 1 - bit)) & 1;
        values.push(bitValue);
      }
      fetched += size;
    }
    return values;
  }

  return { initialize, getBit, setBit, toggleBit, readRegion };
}
