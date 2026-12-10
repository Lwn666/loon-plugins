"""运行一次真实登录，输出香蕉指标的脱敏结构，不保存页面或凭据。"""
import importlib.util
import re

spec = importlib.util.spec_from_file_location('daily', '/data/home/1a2x/daily.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
original = m.metric

def inspect_metric(html, name='bananas'):
    markers = list(re.finditer(r'<(?P<tag>[a-zA-Z0-9]+)\b[^>]*data-member-metric=["\']bananas["\'][^>]*>', html))
    print('BANANAS_METRIC_COUNT=' + str(len(markers)))
    for i, marker in enumerate(markers):
        content = html[marker.end():].split('</' + marker.group('tag') + '>', 1)[0]
        values = []
        for inner in re.findall(r'<dd\b[^>]*>([\s\S]*?)</dd>', content):
            value = re.sub(r'<[^>]*>', '', inner).strip()
            values.append(value if re.fullmatch(r'[\d,\s]+', value) else '(非纯数字)')
        print('METRIC_NODE tag=%s dd_count=%d numeric_values=%s' % (marker.group('tag'), len(values), values))
    result = original(html, name)
    print('ACTUAL_METRIC_RESULT=' + str(result))
    return result

m.metric = inspect_metric
raise SystemExit(m.run(['--no-notify']))
