"""Build the static comparisons from the public review service."""

import argparse
import json
from pathlib import Path
import shutil
from urllib.parse import urlencode
from urllib.request import urlopen


ORIGIN = 'https://devmachine.tail31d281.ts.net:8443'
SOURCE = Path(__file__).resolve().parent
CORPORA = ('arxiv', 'scopus')


def download(path):
    with urlopen(ORIGIN + path, timeout=60) as response:
        return response.read()


def export(site):
    charts = {
        corpus: json.loads(download(f'/{corpus}/api/review?chart=1'))
        for corpus in CORPORA
    }
    versions = {corpus: chart['version'] for corpus, chart in charts.items()}
    families = json.loads(download('/compare/families.json'))
    if not all(chart['codes'] for chart in charts.values()) or not families:
        raise ValueError('The review service returned an empty comparison.')
    report = download('/compare/temas.pdf?' + urlencode(versions))
    if not report.startswith(b'%PDF-'):
        raise ValueError('The review service did not return a PDF.')

    comparison = site / 'compare'
    comparison.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SOURCE / 'index.html', site / 'index.html')
    for name in ('index.html', 'compare.js', 'style.css'):
        shutil.copyfile(SOURCE / 'compare' / name, comparison / name)
    for name, data in {**charts, 'families': families}.items():
        (comparison / f'{name}.json').write_text(
            json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n',
            encoding='utf-8',
        )
    (comparison / 'temas.pdf').write_bytes(report)
    print(f"Exported arXiv v{versions['arxiv']} and Scopus v{versions['scopus']}.")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    export(parser.parse_args().output)
