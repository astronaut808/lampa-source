import DB from './db'

let Cache = new DB('cache',[
    'screensavers',
    'plugins',
    'backgrounds',
    'images',
    'themes',
    'other',
    'timetable',
    'cards',
    'storage'
],7,[
    // shortcut: в 'other' безгранично растёт только request-кеш — чистим его; другой писатель появится — добавим правило
    {store: 'other', prefix: 'request_', days: 30}
])

export default Cache