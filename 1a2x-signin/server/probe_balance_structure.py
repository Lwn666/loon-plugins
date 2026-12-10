"""仅输出余额附近标签/字段名/纯数字；不保存完整页面。"""
import importlib.util
import re
from html.parser import HTMLParser

spec = importlib.util.spec_from_file_location('daily', '/data/home/1a2x/daily.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class RedactedFragment(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
    def handle_starttag(self, tag, attrs):
        attrs = [('class', v) for k, v in attrs if k == 'class' and len(v or '') < 90]
        self.parts.append('<' + tag + ''.join(' class="' + (v or '') + '"' for _, v in attrs) + '>')
    def handle_endtag(self, tag):
        self.parts.append('</' + tag + '>')
    def handle_data(self, text):
        text = text.strip()
        if re.fullmatch(r'[\d,\s]+', text):
            self.parts.append(text)
        elif '香蕉' in text:
            self.parts.append('香蕉')
        elif text:
            self.parts.append('[text]')

def inspect_metric(html, name='bananas'):
    for i, match in enumerate(list(re.finditer('香蕉', html))[:8]):
        parser = RedactedFragment()
        parser.feed(html[max(0, match.start()-230):match.end()+230])
        print('REDACTED_BALANCE_FRAGMENT_' + str(i) + '=' + ''.join(parser.parts))
    print('PARSER_BEFORE=None (no signature guess)')
    return None

m.metric = inspect_metric
raise SystemExit(m.run(['--no-notify']))
