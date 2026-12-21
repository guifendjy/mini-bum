"""Package the demos into offline HTML files with their frozen library builds."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent
bundles = {}
for file in ['minibum.wrapper.js', 'release.js']:
    bundles[file] = base64.b64encode((root / 'vendor' / file).read_bytes()).decode('ascii')

def package(page, module, output):
    html = (root / page).read_text()
    script = (root / module).read_text()
    for file, bundle in bundles.items():
        script = script.replace(f"'./vendor/{file}'", "'data:text/javascript;base64," + bundle + "'")
    if page == 'index.html':
        css = (root / 'style.css').read_text()
        html = html.replace('<link rel="stylesheet" href="./style.css">', '<style>' + css + '</style>')
    html = html.replace('href="./benchmark.html"', 'href="./benchmark-standalone.html"')
    html = html.replace('href="./lifecycle-probe.html"', 'href="./lifecycle-probe-standalone.html"')
    html = html.replace('href="./"', 'href="./standalone.html"')
    html = html.replace(f'<script type="module" src="./{module}"></script>', '<script type="module">' + script + '</script>')
    (root / output).write_text(html)
    print(f'Created {output} (offline, no server required).')

package('index.html', 'app.js', 'standalone.html')
package('benchmark.html', 'benchmark.js', 'benchmark-standalone.html')
package('lifecycle-probe.html', 'lifecycle-probe.js', 'lifecycle-probe-standalone.html')
