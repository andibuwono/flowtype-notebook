"""Run stdin as Python under Landlock: reads only the interpreter and libraries, writes only one work folder."""
import ctypes,os,resource,struct,sys
lib,work=sys.argv[1:3];libc=ctypes.CDLL(None,use_errno=True)
READ=(1<<0)|(1<<2)|(1<<3);ALL=(1<<15)-1
attr=struct.pack('QQ',ALL,3)
rules=libc.syscall(444,attr,len(attr),0);assert rules>=0,'landlock unavailable'
def allow(path,access):
    if not os.path.exists(path):return
    fd=os.open(path,os.O_PATH);assert libc.syscall(445,rules,1,struct.pack('=Qi',access,fd),0)==0,path;os.close(fd)
for path in ('/usr','/lib','/lib64','/opt/conda','/dev/urandom','/dev/null',lib):allow(path,READ if os.path.isdir(path) else (1<<2)|(1<<1))
allow(work,ALL)
source=sys.stdin.read();os.chdir(work)
resource.setrlimit(resource.RLIMIT_CPU,(20,20));resource.setrlimit(resource.RLIMIT_AS,(6<<30,6<<30));resource.setrlimit(resource.RLIMIT_FSIZE,(10<<20,10<<20))
assert libc.prctl(38,1,0,0,0)==0;assert libc.syscall(446,rules,0)==0
sys.path[:]=[p for p in sys.path if p.startswith('/opt/conda')]+[lib];sys.argv=['cell']
exec(compile(source,'<cells>','exec'),{'__name__':'__main__','__builtins__':__builtins__})
