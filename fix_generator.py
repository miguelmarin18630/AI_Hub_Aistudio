#!/usr/bin/env python3
with open('public/app.js', 'r', encoding='utf-8') as f:
    content = f.read()

old_func = """function renderCenterMode() {
  const model = state.selected;
  const isGenerator = model && (model.category === "image" || model.category === "video");
  $("composer").hidden = !!isGenerator;
  $("generator").hidden = !isGenerator;
  if (!isGenerator) return;"""

new_func = """function renderCenterMode() {
  const model = state.selected;
  const isGenerator = model && (model.category === "image" || model.category === "video");
  // Mantener el row de adjuntos visible para chat sin proyecto
  $("generator").hidden = !isGenerator;
  if (!isGenerator) return;"""

if old_func in content:
    content = content.replace(old_func, new_func)
    with open('public/app.js', 'w', encoding='utf-8') as f:
        f.write(content)
    print('Modified renderCenterMode successfully')
else:
    print('Pattern not found')
    # Debug: show what's around line 2388
    lines = content.split('\n')
    for i in range(2388, 2405):
        print(f'Line {i+1}: {lines[i]}')