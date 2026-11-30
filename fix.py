#!/usr/bin/env python3
with open('src/custom.ts', 'r', encoding='utf-8') as f:
    lines = f.readlines()

# Replace line 388 (index 387): change the if condition
old_line388 = '    if (!modelId || seenIds.has(modelId)) continue;\n'
new_line388 = '    const uniqueKey = `${pid}:${modelId}`;\n    if (!modelId || seenIds.has(uniqueKey)) continue;\n'

# Replace line 391 (index 390): change seenIds.add
old_line391 = '    seenIds.add(modelId);\n'
new_line391 = '    seenIds.add(uniqueKey);\n'

if lines[387] == old_line388:
    lines[387] = new_line388
    print("Replaced line 388")
else:
    print(f"Line 388 mismatch: {repr(lines[387])}")

if lines[390] == old_line391:
    lines[390] = new_line391
    print("Replaced line 391")
else:
    print(f"Line 391 mismatch: {repr(lines[390])}")

with open('src/custom.ts', 'w', encoding='utf-8') as f:
    f.writelines(lines)

print("Done")