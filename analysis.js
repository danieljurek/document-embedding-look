function dot(left, right) {
  let total = 0;
  for (let i = 0; i < left.length; i++) total += left[i] * right[i];
  return total;
}

function project(vectors) {
  const dimensions = vectors[0].length;
  const mean = new Float64Array(dimensions);
  for (const vector of vectors) {
    for (let i = 0; i < dimensions; i++) mean[i] += vector[i] / vectors.length;
  }
  const centered = vectors.map(vector => Float64Array.from(vector, (value, i) => value - mean[i]));
  // Subtract each recovered component before solving for the next one.
  const axes = Array.from({ length: 3 }, (_, axis) => {
    let direction = Float64Array.from(mean, (_, i) => Math.sin((i + 1) * (axis + 1) * 1.618));
    for (let iteration = 0; iteration < 24; iteration++) {
      const next = new Float64Array(dimensions);
      for (const vector of centered) {
        const weight = dot(vector, direction);
        for (let i = 0; i < dimensions; i++) next[i] += weight * vector[i];
      }
      const norm = Math.sqrt(dot(next, next));
      if (norm < 1e-12) return vectors.map(() => 0);
      for (let i = 0; i < dimensions; i++) next[i] /= norm;
      direction = next;
    }
    return centered.map(vector => {
      const value = dot(vector, direction);
      for (let i = 0; i < dimensions; i++) vector[i] -= value * direction[i];
      return value;
    });
  });
  const extent = Math.max(1e-9, ...axes.map(axis => axis.reduce((max, value) => Math.max(max, Math.abs(value)), 0)));
  return vectors.map((_, i) => axes.map(axis => axis[i] / extent));
}

const distance = (left, right) => Math.max(0, 1 - dot(left, right));

function chooseSeeds(vectors, count) {
  if (!vectors.length) return [];
  const centers = [vectors[0]];
  const closest = vectors.map(() => Infinity);
  while (centers.length < count) {
    let farthest = 0;
    vectors.forEach((vector, i) => {
      const center = centers.at(-1);
      let squared = 0;
      for (let j = 0; j < vector.length; j++) squared += (vector[j] - center[j]) ** 2;
      closest[i] = Math.min(closest[i], squared);
      if (closest[i] > closest[farthest]) farthest = i;
    });
    if (closest[farthest] < 1e-9) break;
    centers.push(vectors[farthest]);
  }
  return centers;
}

function cluster(vectors, centers) {
  let previous = [];
  let groups;
  for (let iteration = 0; iteration < 20; iteration++) {
    const sizes = centers.map(() => 0);
    const errors = [];
    groups = vectors.map((vector, index) => {
      let best = previous[index] ?? centers.indexOf(vector);
      best = Math.max(0, best);
      let minimum = distance(vector, centers[best]);
      for (let i = 0; i < centers.length; i++) {
        const candidate = distance(vector, centers[i]);
        if (candidate < minimum - 1e-12) {
          minimum = candidate;
          best = i;
        }
      }
      sizes[best]++;
      errors[index] = minimum;
      return best;
    });
    for (let group = 0; group < centers.length; group++) {
      if (sizes[group]) continue;
      let farthest = -1;
      for (let i = 0; i < groups.length; i++) {
        if (sizes[groups[i]] > 1 && (farthest === -1 || errors[i] > errors[farthest])) farthest = i;
      }
      sizes[groups[farthest]]--;
      sizes[group]++;
      groups[farthest] = group;
    }
    if (groups.every((group, i) => group === previous[i])) break;
    previous = groups;
    const sums = centers.map(center => new Float64Array(center.length));
    vectors.forEach((vector, i) => {
      const sum = sums[groups[i]];
      for (let j = 0; j < sum.length; j++) sum[j] += vector[j];
    });
    centers = sums.map((sum, i) => {
      const norm = Math.sqrt(dot(sum, sum));
      return norm ? sum.map(value => value / norm) : centers[i];
    });
  }
  return groups;
}

function findOutliers(vectors) {
  // Compare each document with its nearest neighbor in the original embedding space.
  const nearest = vectors.map(() => Infinity);
  for (let i = 0; i < vectors.length; i++) {
    for (let j = 0; j < i; j++) {
      const value = distance(vectors[i], vectors[j]);
      nearest[i] = Math.min(nearest[i], value);
      nearest[j] = Math.min(nearest[j], value);
    }
  }
  const sorted = nearest.toSorted((left, right) => left - right);
  const lower = sorted[Math.floor((sorted.length - 1) * .25)];
  const upper = sorted[Math.floor((sorted.length - 1) * .75)];
  const threshold = upper + Math.max(.02, 1.5 * (upper - lower));
  return nearest.map(value => vectors.length >= 4 && value > threshold);
}

let vectors, seeds;
self.onmessage = ({ data }) => {
  if (data.count !== undefined) {
    const groups = cluster(vectors, seeds.slice(0, data.count));
    self.postMessage({ count: data.count, groups });
    return;
  }
  const { points, maxClusters } = data;
  vectors = points.map(point => Float64Array.from(point.vector));
  seeds = chooseSeeds(vectors, maxClusters);
  const defaultCount = Math.min(seeds.length, Math.max(1, Math.round(Math.sqrt(vectors.length / 3))));
  if (!points.length) return self.postMessage({ points: [], defaultCount, maxCount: 0 });
  const locations = project(vectors);
  const groups = cluster(vectors, seeds.slice(0, defaultCount));
  const outliers = findOutliers(vectors);
  self.postMessage({
    defaultCount,
    maxCount: seeds.length,
    points: points.map(({ id, name, heading }, i) => ({
      id, name, heading, location: locations[i], group: groups[i], outlier: outliers[i],
    })),
  });
};
