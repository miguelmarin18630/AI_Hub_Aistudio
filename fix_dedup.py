import re

with open('src/custom.ts', 'r', encoding='utf-8') as f:
    content = f.read()

old = """  const seenIds = new Set<string>();

  for (const item of raw) {
    const rawId = String(item.id || item.name || "").trim();
    const modelId = rawId.startsWith("models/") ? rawId.slice("models/".length) : rawId;
    if (!modelId || seenIds.has(modelId)) continue;
    const category = classify(modelId);
    if (!category) continue;
    seenIds.add(modelId);"""

new = """  const seenIds = new Set<string>();

  for (const item of raw) {
    const rawId = String(item.id || item.name || "").trim();
    const modelId = rawId.startsWith("models/") ? rawId.slice("models/".length) : rawId;
    const uniqueKey = `${pid}:${modelId}`;
    if (!modelId || seenIds.has(uniqueKey)) continue;
    const category = classify(modelId);
    if (!category) continue;
    seenIds.add(uniqueKey);"""

if old in content:
    content = content.replace(old, new)
    with open('src/custom.ts', 'w', encoding='utf-8') as f:
        f.write(content)
    print('Replaced successfully')
else:
    print('Pattern not found')
    # Show what's around line 382
    lines = content.split('\n')
    for i, line in enumerate(lines[378:395], start=379):
        print(f'{i}: {line}')