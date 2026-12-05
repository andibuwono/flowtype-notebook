export interface FileScope {module?:string;requirements:boolean}

export const stdlib=new Set('abc annotationlib antigravity argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 cProfile calendar cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime dbm decimal difflib dis doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder msvcrt multiprocessing netrc nt ntpath nturl2path numbers opcode operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo'.split(' '));
const keywords=new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));

// File authority comes from the writer's typed instruction, never a reference cell or a tool reply.
export function fileScope(question:string):FileScope|undefined {
  if(!/\b(create|write|save|move|extract|split|refactor|generate|add|make|update|buat|pindahkan|tambahkan)\b/i.test(question))return;
  const names=Array.from(question.matchAll(/[\w.\-/:\\]+\.(?:py|txt)\b/gi),m=>m[0]);
  const modules=[...new Set(names.filter(name=>name.endsWith('.py')))];
  if(!modules.length && /\b(?:python module|python file|\.py file)\b/i.test(question))modules.push('helpers.py');
  const requirements=names.includes('requirements.txt') || /\b(?:requirements file|requirements list)\b/i.test(question) ||
    (modules.length>0 && /\b(?:dependencies|requirements)\b/i.test(question));
  if(!modules.length&&!requirements)return;
  if(modules.length>1 || names.some(name=>name!=='requirements.txt' && !/^[A-Za-z][A-Za-z0-9_]{0,63}\.py$/.test(name)))
    throw new Error('Choose one Python module name beside the notebook, for example helpers.py, and optionally requirements.txt.');
  const module=modules[0];
  if(module && (stdlib.has(module.slice(0,-3)) || keywords.has(module.slice(0,-3)) || ['sitecustomize','usercustomize'].includes(module.slice(0,-3))))
    throw new Error('Choose a module name that does not shadow Python startup or standard library modules.');
  return {module,requirements};
}
