# Compiles the rules in memory with Proxmox's own code. Applies nothing.
# Proxmox skips a line it can't read, which could lock everyone out, so any
# warning fails the check.
use strict;
use warnings;
use PVE::Cluster;
use PVE::Firewall;

my ($cluster_file, $host_file) = @ARGV;
my @problems;
local $SIG{__WARN__} = sub { push @problems, $_[0] };
PVE::Firewall::set_verbose(1); # otherwise rule errors only go to the syslog

PVE::Cluster::cfs_update();
my $cluster = PVE::Firewall::load_clusterfw_conf($cluster_file);
my $host = PVE::Firewall::load_hostfw_conf($cluster, $host_file);
$cluster->{options}->{enable} = 1;
my ($rules) = PVE::Firewall::compile($cluster, $host);

my $peers = grep { /--dport 5404:5405/ } @{ $rules->{filter}->{'PVEFW-HOST-IN'} || [] };
my $expected = @{ PVE::Cluster::get_nodelist() } - 1;
push @problems, "allows $peers cluster peers instead of $expected\n" if $peers != $expected;

print @problems;
exit(@problems ? 1 : 0);
